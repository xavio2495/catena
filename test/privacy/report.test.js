import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createPeople } from '../../src/admin/people.js';
import { erase, markReused, numbersIn } from '../../src/privacy/erase.js';
import { createPrivacy } from '../../src/privacy/report.js';
import { certificateRegister, peopleSource } from '../../src/pack/sources.js';
import { fingerprint } from '../../src/rules/proof.js';
import { releaseCheck } from '../../src/rules/release.js';
import { createStore } from '../../src/storage/documents.js';
import { memoryKvs } from '../graph/kvs.js';
import { pack, world } from '../portal/site.js';
import { sqliteSql } from '../storage/sqlite.js';

// The accounts Atlassian gives for tests: one active, one closed.
const ACTIVE = '5be24ad8b1653240376955d2';
const CLOSED = '5be24ba3f91c106033269289';
const OTHER = '557058:0f0e2a3b-1111-4222-8333-944455556666';
const DAY = 24 * 3_600_000;
const START = Date.parse('2026-12-22T09:00:00Z');
const logs = [];
for (const level of ['log', 'error']) console[level] = (...args) => logs.push(JSON.stringify(args));

let s;
function setup(over = {}) {
  const store = createStore(sqliteSql());
  const kvs = memoryKvs();
  const reports = [];
  const deleted = [];
  const state = { time: START, answers: [], fail: null, name: 'New Name' };
  const run = createPrivacy({
    store, kvs, fos: { delete: async (key) => deleted.push(key) }, now: () => new Date(state.time), nameOf: async () => state.name,
    report: async (accounts) => { reports.push(accounts); if (state.fail) throw state.fail; return state.answers.filter((a) => accounts.some((x) => x.accountId === a.accountId)); },
    ...over,
  });
  return { store, kvs, reports, deleted, state, run };
}
beforeEach(() => { logs.length = 0; s = setup(); });

const at = (day) => `2026-12-${String(day).padStart(2, '0')}T08:00:00.000Z`;
const cert = { type: 'sprinkler-fitter', number: 'SF-77', issuer: 'Fitters Board', expires: '2027-12-31' };
const kinds = ['pack', 'gap', 'update', 'evidence', 'projects', 'people', 'privacy'];
const everything = async () => {
  const rows = [];
  for (const kind of kinds) rows.push(...(await s.store.list(kind)).items);
  return JSON.stringify([rows, [...s.kvs.data]]);
};

// One account in every place Catena can store one, beside another account that has to stay.
async function everywhere(id, { store, kvs } = s) {
  const add = (kind, key, body) => store.save(kind, key, body, 0);
  await add('people', 'main', { people: [
    { id: 'P-1', name: 'Dana Fox', organisation: 'Fox Ltd', role: 'technician', certificates: [cert], accountId: id, accountName: 'Dana F', accountSetBy: OTHER, accountSetAt: at(3), changedBy: id, changedAt: at(4) },
    { id: 'P-2', name: 'Ben Hill', role: 'fire-watch', certificates: [{ ...cert, number: 'FW-2', issuer: 'Board' }], accountId: ACTIVE, accountName: 'Ben H', accountSetBy: id, accountSetAt: at(5) },
  ] });
  await add('pack', '1', {
    issueKey: 'WO-1', details: { people: ['P-1', 'P-2'] }, assembledBy: id, assembledAt: at(6), dropped: [{ by: id, at: at(6) }], notified: { Desk: { by: id, at: at(6) } },
    snapshot: { takenAt: at(6), workOrder: { requester: id, approval: { by: id, at: at(6) } } },
    overrides: [{ by: id, at: at(6), reason: 'ok', isAdmin: true, covers: [`approval|["self","${id}","${id}",null]`, 'people|["P-1-certificate SF-77 expires 2026-01-01"]', 'people|["P-2-has no certificate"]'] }],
  });
  const entry = { by: id, at: at(7) };
  await add('gap', 'GAP-1', { status: 'closed', openedBy: id, openedAt: at(7), attestations: [entry], readings: [entry], events: [entry, { name: 'x', at: at(7), by: 'transition' }], takeovers: [entry], handovers: [entry], closure: entry });
  await add('update', 'AB-1', { accountId: id, changedDate: '2026-12-08', status: 'closed', closedBy: { revision: 'D' } });
  await add('projects', 'main', { items: [{ id: '100', key: 'WO', by: id, at: at(9) }] });
  await add('evidence', 'WO-1', {
    recordId: 'WO-1', status: 'accepted', openedAt: at(10), coordinator: 'Dana F', coordinatorId: id, submitterId: id, acceptedBy: id, acceptedAt: at(11),
    people: [{ id, personId: 'P-1', name: 'Dana Fox', role: 'technician', certificates: [cert] }, { id: ACTIVE, personId: 'P-2', name: 'Ben Hill', role: 'fire-watch', certificates: [] }],
    claims: {
      attest: { itemId: 'attest', text: 'done', by: id, submittedBy: id, receivedAt: at(10) },
      photo: { itemId: 'photo', objectKey: 'f/photo', sha256: 'aa', submittedBy: id, receivedAt: at(10) },
      cert: { itemId: 'cert', objectKey: 'f/cert', sha256: 'bb', submittedBy: id, receivedAt: at(10), certificate: { number: 'SF-77', issuer: 'Fitters Board', expires: '2027-12-31', personId: 'P-1' } },
    },
    decisions: [{ itemId: 'attest', decision: 'accept', text: 'done', by: id, reviewedBy: id, reviewedAt: at(11) }],
    files: ['f/photo', 'f/cert', 'f/earlier-cert'],
    result: { checks: [{ code: 'C9', level: 'flag', itemId: null, text: 'Dana Fox: certificate SF-77 expires soon.' }, { code: 'C9', level: 'reject', itemId: null, text: 'Dana Fox: has no certificate.' }, { code: 'C3', level: 'flag', itemId: 'photo', text: 'Photo looks like one on WO-9.' }] },
  });
  await kvs.set('setup:choices', { graphSkipped: true, ruleMarked: { by: id, at: at(12) } });
}

test('the person who marked a setup step is reported too', async () => {
  await s.kvs.set('setup:choices', { ruleMarked: { by: ACTIVE, at: at(12) } });
  await s.run();
  assert.deepEqual(s.reports[0], [{ accountId: ACTIVE, updatedAt: at(12) }]);
});

test('nothing stored: nothing is sent, and the week counts as done', async () => {
  await s.run();
  assert.equal(s.reports.length, 0);
  assert.equal((await s.store.get('privacy', 'main')).body.answered, true);
});

test('each account is reported once with the oldest time it was stored, and an active one is left alone', async () => {
  await everywhere(OTHER);
  const before = JSON.stringify((await s.store.get('people', 'main')));
  await s.run();
  const sent = Object.fromEntries(s.reports[0].map((a) => [a.accountId, a.updatedAt]));
  assert.deepEqual(sent, { [OTHER]: at(3), [ACTIVE]: at(5) });
  assert.deepEqual(Object.keys(s.reports[0][0]), ['accountId', 'updatedAt']);
  assert.equal(JSON.stringify(await s.store.get('people', 'main')), before);
  assert.deepEqual(s.deleted, []);
});

test('every kind of place is found by itself', async () => {
  const whole = setup();
  await everywhere(CLOSED, whole);
  const places = [];
  const walk = (node, path) => {
    if (node === CLOSED) places.push(path);
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, [...path, k]);
  };
  const bodies = {};
  for (const kind of kinds) for (const row of (await whole.store.list(kind)).items) { bodies[kind] = row; walk(row.body, [kind]); }
  assert.ok(places.length >= 26, String(places.length));
  // Only that one place holds the account: it is still reported.
  for (const [kind, ...path] of places) {
    const one = setup();
    const body = JSON.parse(JSON.stringify(bodies[kind].body).replaceAll(CLOSED, ACTIVE));
    const last = path.pop();
    path.reduce((node, key) => node[key], body)[last] = CLOSED;
    await one.store.save(kind, bodies[kind].id, body, 0);
    await one.run();
    assert.ok(one.reports[0].some((a) => a.accountId === CLOSED), [kind, ...path, last].join('.'));
  }
});

test('a time that is missing or in the future is never sent as such', async () => {
  await s.store.save('evidence', 'WO-1', { people: [{ id: ACTIVE, role: 'technician' }], claims: {}, submitterId: ACTIVE }, 0);
  await s.store.save('projects', 'main', { items: [{ id: '1', by: OTHER, at: '2030-01-01T00:00:00Z' }] }, 0);
  await s.run();
  assert.deepEqual(s.reports[0].map((a) => a.updatedAt).toSorted(), ['2026-01-01T00:00:00.000Z', new Date(START).toISOString()]);
});

test('a closed account is erased everywhere, the work stays closed and readable, and others keep their data', async () => {
  await everywhere(CLOSED);
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  await s.store.save('privacy', 'main', { refreshed: { [CLOSED]: at(1) } }, 0); // it was refreshed before
  await s.run();
  const all = await everything();
  for (const gone of [CLOSED, 'Dana', 'Fox', 'SF-77', 'f/cert', 'toDelete']) assert.ok(!all.includes(gone), gone);
  for (const kept of [ACTIVE, 'Ben Hill', 'FW-2', 'f/photo', 'f/earlier-cert', 'P-2-has no certificate', 'Photo looks like', '"transition"']) assert.ok(all.includes(kept), kept);
  assert.deepEqual(s.deleted, ['f/cert'], 'a file that no item names could be anybody\'s');
  const [{ body: people }, { body: record }, { body: gap }, { body: order }] = await Promise.all([['people', 'main'], ['evidence', 'WO-1'], ['gap', 'GAP-1'], ['pack', '1']].map(([k, i]) => s.store.get(k, i)));
  assert.deepEqual([people.people[0].name, people.people[0].certificates, people.people[0].accountId], ['A closed account', [], undefined]);
  assert.deepEqual([record.status, record.coordinator, gap.status], ['accepted', 'A closed account', 'closed']);
  assert.equal(fingerprint(record.claims.attest), fingerprint(record.decisions[0]), 'what was accepted still matches');
  assert.ok(order.overrides[0].by.startsWith('closed:'));
  assert.doesNotMatch(logs.join(), new RegExp(`${CLOSED}|${ACTIVE}|Dana`));
  // Next week it is not reported again.
  s.state.time += 7 * DAY;
  await s.run();
  assert.ok(!s.reports[1].some((a) => a.accountId === CLOSED || a.accountId.startsWith('closed:')));
});

test('an updated account gets its present name, or none, and is reported from then on with the new time', async () => {
  await everywhere(OTHER);
  s.state.answers = [{ accountId: OTHER, status: 'updated' }];
  await s.run();
  const read = async () => [(await s.store.get('people', 'main')).body.people[0].accountName, (await s.store.get('evidence', 'WO-1')).body.coordinator];
  assert.deepEqual(await read(), ['New Name', 'New Name']);
  assert.equal((await s.store.get('people', 'main')).body.people[0].name, 'Dana Fox', 'the contractor name is not from Atlassian');
  Object.assign(s.state, { name: null, time: START + 7 * DAY });
  await s.run();
  assert.equal(s.reports[1].find((a) => a.accountId === OTHER).updatedAt, new Date(START).toISOString());
  assert.deepEqual(await read(), [undefined, 'Site coordinator']);
});

test('someone else saves while the erasure runs: both changes stay', async () => {
  await everywhere(CLOSED);
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  const { save } = s.store;
  s.store.save = async (kind, id, body, version) => {
    if (kind === 'gap') {
      s.store.save = save;
      const found = await s.store.get('gap', id);
      await save('gap', id, { ...found.body, note: 'new', openedBy: CLOSED }, found.version);
    }
    return save(kind, id, body, version);
  };
  await s.run();
  assert.equal((await s.store.get('gap', 'GAP-1')).body.note, 'new');
  assert.ok(!(await everything()).includes(CLOSED));
});

test('an erasure that is cut off is finished the next day without a new report', async () => {
  for (const kind of ['pack', 'evidence', 'people']) {
    s = setup();
    await everywhere(CLOSED);
    s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
    const { save } = s.store;
    s.store.save = async (k, ...rest) => { if (k === kind) throw new Error('down'); return save(k, ...rest); };
    await assert.rejects(s.run(), /still to be erased/);
    assert.ok((await everything()).includes('Dana Fox'), 'the contractor record goes last');
    s.store.save = save;
    s.state.time += DAY;
    await s.run();
    const all = await everything();
    for (const gone of [CLOSED, 'Dana', 'SF-77']) assert.ok(!all.includes(gone), `${kind} ${gone}`);
    assert.equal(s.reports.length, 1);
  }
});

test('a failed report changes nothing, logs no ids, and is tried again the next day, not sooner', async () => {
  await everywhere(CLOSED);
  s.state.fail = { status: 403, body: CLOSED };
  await assert.rejects(s.run(), /report failed/);
  assert.match(logs.join(), /403/);
  assert.doesNotMatch(logs.join(), new RegExp(CLOSED));
  assert.ok((await everything()).includes('Dana Fox'));
  s.state.fail = null;
  s.state.time += 60_000;
  await s.run();
  assert.equal(s.reports.length, 1);
  s.state.time = START + DAY;
  await s.run();
  assert.equal(s.reports.length, 2);
});

test('two runs in one week, or at once, send one report', async () => {
  await everywhere(ACTIVE);
  await Promise.all([s.run(), s.run()]);
  for (let day = 1; day < 7; day += 1) { s.state.time = START + day * DAY; await s.run(); }
  assert.equal(s.reports.length, 1);
  s.state.time = START + 7 * DAY - 60_000; // the daily run is not exact
  await s.run();
  assert.equal(s.reports.length, 2);
});

test('something that cannot be erased does not hold up the next report', async () => {
  await everywhere(CLOSED);
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  const { version } = await s.store.get('pack', '1');
  await s.store.hold('pack', '1', version);
  await assert.rejects(s.run(), /1 record/);
  s.state.time += DAY;
  await assert.rejects(s.run(), /1 record/, 'still said on a day without a report');
  s.state.time += 6 * DAY;
  await assert.rejects(s.run(), /1 record/);
  assert.equal(s.reports.length, 2);
});

test('more records than one page are all reported', async () => {
  for (let i = 0; i < 205; i += 1) await s.store.save('gap', `GAP-${i}`, { openedBy: `acc-${i}`, openedAt: at(1) }, 0);
  await s.run();
  assert.equal(s.reports[0].length, 205);
});

const window = { start: '2026-12-22T10:00:00Z', end: '2026-12-22T16:00:00Z' };
async function closeAll(store, ids) {
  await createPrivacy({ store, kvs: memoryKvs(), fos: { delete: async () => {} }, nameOf: async () => null, report: async () => ids.map((accountId) => ({ accountId, status: 'closed' })) })();
}

test('release: what was refused stays refused after an erasure', async () => {
  const verdict = async () => {
    const { people } = (await s.store.get('people', 'main')).body;
    const { snapshot } = (await s.store.get('pack', '1')).body;
    const result = releaseCheck({ timeZone: 'Europe/London', takenAt: START, workOrder: { key: 'WO-1', assetKey: 'CV-3', window, ...snapshot.workOrder }, people: peopleSource(people, ['P-1']), certificateRegister: certificateRegister(people) }, pack, window.start);
    return result.blocks.filter((b) => ['people', 'approval'].includes(b.rule)).map((b) => b.id);
  };
  const old = { ...cert, expires: '2026-01-01' };
  await s.store.save('people', 'main', { people: [{ id: 'P-1', name: 'Dana', role: 'technician', certificates: [old], accountId: CLOSED }] }, 0);
  await s.store.save('pack', '1', { snapshot: { workOrder: { requester: CLOSED, approval: { by: CLOSED } } } }, 0);
  const before = await verdict();
  assert.ok(before.includes('approval:self') && before.some((id) => id.startsWith('people:P-1')));
  await closeAll(s.store, [CLOSED]);
  const after = await verdict();
  assert.ok(after.includes('approval:self') && after.some((id) => id.startsWith('people:P-1')));
});

test('evidence: a statement by one closed person never passes for another\'s, and nobody passes without certificates', async () => {
  const w = await world();
  await w.open('ABC-1', 'ana', { people: ['ana', 'ben'].map((id) => ({ id, personId: `P-${id}`, name: id, role: 'technician', certificates: [cert] })) });
  const { body, version } = await w.store.get('evidence', 'ABC-1');
  assert.ok(Date.parse(body.openedAt), 'a record says since when it holds its people');
  const claims = { attest: { itemId: 'attest', text: 'done', by: 'ben', at: window.start, submittedBy: 'ben', receivedAt: window.start } };
  await w.store.save('evidence', 'ABC-1', { ...body, tag: { nonce: 'N', printedAt: window.start }, status: 'checking', checkingAt: window.start, submitterId: 'ana', claims }, version);
  await closeAll(w.store, ['ana', 'ben']);
  await w.evidence.check('ABC-1');
  const { status, result, people } = (await w.store.get('evidence', 'ABC-1')).body;
  assert.equal(new Set(people.map((p) => p.id)).size, 2);
  assert.equal(status, 'rejected');
  const texts = result.checks.map((c) => c.text).join();
  assert.match(texts, /not by the submitter/);
  assert.match(texts, /has no .*certificate/);
});

test('an account id inside what an override covers is found by itself and erased', async () => {
  await s.store.save('pack', '1', { overrides: [{ by: ACTIVE, at: at(6), covers: [`approval|["self","${CLOSED}","${CLOSED}",null]`] }] }, 0);
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  await s.run();
  assert.deepEqual(s.reports[0].find((a) => a.accountId === CLOSED), { accountId: CLOSED, updatedAt: at(6) });
  const { body } = await s.store.get('pack', '1');
  assert.match(body.overrides[0].covers[0], /^approval\|\["self","(closed:[\w-]+)","\1",null\]$/);
});

test('files of others are never deleted, also when they are sent during the erasure', async () => {
  await everywhere(CLOSED);
  const found = await s.store.get('evidence', 'WO-1');
  await s.store.save('evidence', 'WO-1', { ...found.body, files: ['f/photo', 'f/cert', 'f/active'] }, found.version);
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  const { save } = s.store;
  s.store.save = async (kind, id, body, version) => {
    if (kind === 'evidence') {
      s.store.save = save;
      const now = await s.store.get('evidence', id);
      await save('evidence', id, { ...now.body, claims: { ...now.body.claims, extra: { itemId: 'extra', objectKey: 'f/active', submittedBy: ACTIVE, receivedAt: at(12) } } }, now.version);
    }
    return save(kind, id, body, version);
  };
  await s.run();
  const { body } = await s.store.get('evidence', 'WO-1');
  assert.deepEqual([s.deleted, body.claims.extra.objectKey, body.files, body.toDelete], [['f/cert'], 'f/active', ['f/photo', 'f/active'], undefined]);
});

test('a file that could not be deleted is still named, and goes the next day', async () => {
  let down = true;
  const deleted = [];
  s = setup({ fos: { delete: async (key) => { if (down) throw new Error('down'); deleted.push(key); } } });
  await everywhere(CLOSED);
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  await assert.rejects(s.run(), /1 record/);
  assert.deepEqual((await s.store.get('evidence', 'WO-1')).body.toDelete, ['f/cert']);
  // Also when a new report comes first, which no longer finds the account.
  down = false;
  s.state.time += DAY;
  await s.run();
  assert.deepEqual(deleted, ['f/cert']);
  assert.ok(!(await everything()).includes('f/cert'));
});

test('a file left over is kept in mind past a report that no longer finds its account', async () => {
  let down = true;
  const deleted = [];
  s = setup({ fos: { delete: async (key) => { if (down) throw new Error('down'); deleted.push(key); } } });
  await s.store.save('evidence', 'WO-1', { people: [], claims: { cert: { itemId: 'cert', objectKey: 'f/cert', submittedBy: CLOSED, receivedAt: at(9), certificate: { number: 'X', personId: CLOSED } } }, decisions: [] }, 0);
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  await assert.rejects(s.run());
  s.state.time += 7 * DAY;
  await assert.rejects(s.run());
  down = false;
  s.state.time += DAY;
  await s.run();
  assert.deepEqual(deleted, ['f/cert']);
});

const twoWith = (number) => [{ id: 'P-1', name: 'Dana', role: 'technician', certificates: [cert], accountId: CLOSED }, { id: 'P-2', name: 'Ben', role: 'technician', certificates: [{ ...cert, number }], accountId: ACTIVE }];
const reuseBlocks = async () => {
  const { people } = (await s.store.get('people', 'main')).body;
  return releaseCheck({ timeZone: 'Europe/London', takenAt: START, workOrder: { key: 'WO-1', assetKey: 'CV-3', window, requester: 'r', approval: { by: 'q' } }, people: peopleSource(people, ['P-2']), certificateRegister: certificateRegister(people) }, pack, window.start)
    .blocks.filter((b) => b.id.startsWith('people:P-2')).map((b) => b.text);
};

test('release: a number shared with a closed person stays refused, with nothing about that person', async () => {
  await s.store.save('people', 'main', { people: twoWith('sf 77') }, 0);
  const before = await reuseBlocks();
  assert.match(before.join(), /already used/);
  await closeAll(s.store, [CLOSED]);
  assert.deepEqual(await reuseBlocks(), before);
  const { body, version } = await s.store.get('people', 'main');
  assert.deepEqual(body.people[1].certificates, [{ ...cert, number: 'sf 77', reused: true }]);
  // Saving the form again does not clear it; another number does.
  const people = createPeople({ store: s.store, pack });
  const form = { id: 'P-2', name: 'Ben', role: 'technician', version };
  await assert.rejects(people.save({ ...form, certificates: [{ ...cert, number: 'SF-77' }] }, 'admin'), /already recorded/);
  await people.save({ ...form, certificates: [{ ...cert, number: 'SF-78' }] }, 'admin');
  assert.deepEqual(await reuseBlocks(), []);
});

test('a number held by nobody else is not marked', async () => {
  await s.store.save('people', 'main', { people: twoWith('SF-78') }, 0);
  await closeAll(s.store, [CLOSED]);
  assert.ok(!(await everything()).includes('reused'));
});

test('the mark is there before the number goes, so a run cut off between them cannot free it', async () => {
  await s.store.save('people', 'main', { people: twoWith('SF-77') }, 0);
  const { save } = s.store;
  let saves = 0;
  s.store.save = async (kind, ...rest) => { if (kind === 'people' && (saves += 1) === 2) throw new Error('down'); return save(kind, ...rest); };
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  await assert.rejects(s.run());
  assert.match((await reuseBlocks()).join(), /already used/);
  s.store.save = save;
  s.state.time += DAY;
  await s.run();
  assert.match((await reuseBlocks()).join(), /already used/);
  assert.ok(!(await everything()).includes('Dana'));
});

// A record under check, with one certificate sent by the given account.
async function checking(w, key, by, people, number = 'SF-77') {
  await w.open(key, by, { outcome: 'replaced', people: people.map((id) => ({ id, personId: `P-${id}`, name: id, role: 'technician', certificates: [{ ...cert, number: `OWN-${id}` }] })) });
  const { body, version } = await w.store.get('evidence', key);
  const claims = { 'valve-certificate': { itemId: 'valve-certificate', sha256: `x${key}`, objectKey: `f/${key}`, submittedBy: by, receivedAt: window.start, certificate: { ...cert, number, personId: by } } };
  await w.store.save('evidence', key, { ...body, tag: { nonce: 'N', printedAt: window.start }, status: 'checking', checkingAt: window.start, submitterId: by, claims }, version);
}

test('evidence: a number a reviewer accepted for a closed person stays refused for another', async () => {
  const w = await world();
  await checking(w, 'ABC-1', 'ana', ['ana']);
  const first = await w.store.get('evidence', 'ABC-1');
  await w.store.save('evidence', 'ABC-1', { ...first.body, status: 'accepted', decisions: [{ itemId: 'valve-certificate', decision: 'accept', reviewedBy: 'rev', reviewedAt: window.start }] }, first.version);
  await checking(w, 'ABC-2', 'ben', ['ben']);
  await closeAll(w.store, ['ana']);
  await w.evidence.check('ABC-2');
  const { body } = await w.store.get('evidence', 'ABC-2');
  const refused = (record) => record.result.checks.some((c) => c.code === 'C8' && c.level === 'reject' && /already used/.test(c.text));
  assert.ok(refused(body));
  // Sending it again is the usual next step, and does not clear the refusal. Another number does.
  const again = async (number) => {
    const { number: _, type, ...rest } = cert;
    await w.submit('ben', 'ABC-2', [{ itemId: 'valve-certificate', objectKey: w.put('ABC-2', Buffer.from('%PDF-1.7')), certificate: { ...rest, number, reused: false } }]);
    return refused((await w.store.get('evidence', 'ABC-2')).body);
  };
  assert.deepEqual([await again('sf 77'), await again('SF-77'), await again('SF-78')], [true, true, false]);
});

test('evidence: a check that runs during the erasure does not write the data back', async () => {
  const w = await world();
  await checking(w, 'ABC-1', 'ana', ['ana', 'ben']);
  const { save } = w.store;
  let once = false;
  w.store.save = async (kind, ...rest) => {
    if (kind === 'evidence' && !once) { once = true; await closeAll({ ...w.store, save }, ['ana']); }
    return save(kind, ...rest);
  };
  await w.evidence.check('ABC-1');
  const { body } = await w.store.get('evidence', 'ABC-1');
  assert.ok(once && body.status === 'rejected');
  assert.doesNotMatch(JSON.stringify([body.claims, body.people]), /"ana"|SF-77|f\/ABC-1/);
});

test('a claim is erased by who sent it, also when that person is off the record', async () => {
  await s.store.save('evidence', 'WO-1', { people: [{ id: 'closed:x', name: 'A closed account', certificates: [] }], decisions: [], claims: { cert: { itemId: 'cert', objectKey: 'f/cert', submittedBy: CLOSED, certificate: { ...cert, personId: 'P-1' } } } }, 0);
  await closeAll(s.store, [CLOSED]);
  assert.doesNotMatch(await everything(), /SF-77|f\/cert/);
});

test('a name that cannot be read just now stays, is tried the next day, and does not hold up an erasure', async () => {
  let down = true;
  s = setup({ nameOf: async () => { if (down) throw Object.assign(new Error(ACTIVE), { status: 503 }); return 'New Name'; } });
  await s.store.save('evidence', 'WO-1', { coordinatorId: ACTIVE, coordinator: 'Real Name', people: [], claims: {} }, 0);
  await s.store.save('projects', 'main', { items: [{ id: '1', by: CLOSED, at: at(9) }] }, 0);
  s.state.answers = [{ accountId: ACTIVE, status: 'updated' }, { accountId: CLOSED, status: 'closed' }];
  await assert.rejects(s.run(), /1 account name/);
  const name = async () => (await s.store.get('evidence', 'WO-1')).body.coordinator;
  assert.equal(await name(), 'Real Name');
  assert.ok(!(await everything()).includes(CLOSED));
  assert.match(logs.join(), /503/);
  assert.doesNotMatch(logs.join(), new RegExp(ACTIVE));
  down = false;
  s.state.time += DAY;
  await s.run();
  assert.equal(await name(), 'New Name');
  assert.equal(s.reports.length, 1);
});

test('the setup choices keep what someone else changes during the run', async () => {
  await everywhere(CLOSED);
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  const { save } = s.store;
  s.store.save = async (kind, ...rest) => {
    if (kind === 'people') await s.kvs.set('setup:choices', { ...(await s.kvs.get('setup:choices')), graphSkipped: false });
    return save(kind, ...rest);
  };
  await s.run();
  const choices = await s.kvs.get('setup:choices');
  assert.equal(choices.graphSkipped, false);
  assert.ok(choices.ruleMarked.by.startsWith('closed:') && choices.ruleMarked.at === at(12));
});

test('only a number that would have been refused is marked, and only for another person on another record', () => {
  const claim = (by, personId, number = 'SF-77') => ({ submittedBy: by, objectKey: `f/${by}`, certificate: { number, personId } });
  const record = (decision) => ({ people: [], decisions: [{ itemId: 'c', decision }], claims: { c: claim(CLOSED, 'P-1') } });
  const closed = new Map([[CLOSED, 'closed:x']]);
  assert.deepEqual(numbersIn('evidence', 'WO-1', record('reject'), closed), [], 'a use no reviewer accepted refuses nobody');
  const numbers = numbersIn('evidence', 'WO-1', record('accept'), closed);
  const marked = (id, personId) => markReused('evidence', id, { people: [], claims: { c: claim(ACTIVE, personId, 'sf77') } }, numbers).claims.c.certificate.reused;
  assert.deepEqual([marked('WO-2', 'P-2'), marked('WO-2', 'P-1'), marked('WO-1', 'P-2')], [true, undefined, undefined]);
  // A file that still waits to be deleted is not forgotten when the next account goes.
  const next = erase('evidence', { ...record('accept'), toDelete: ['f/older'] }, { closed, names: new Map(), personIds: [] });
  assert.deepEqual(next.toDelete, ['f/older', `f/${CLOSED}`]);
});

test('a damaged record without claims does not stop the erasure of the others', async () => {
  await everywhere(CLOSED);
  await s.store.save('evidence', 'WO-0', { people: [] }, 0);
  const { body, version } = await s.store.get('evidence', 'WO-1');
  await s.store.save('evidence', 'WO-1', { ...body, decisions: [...body.decisions, { itemId: 'cert', decision: 'accept' }] }, version); // so numbers are compared
  s.state.answers = [{ accountId: CLOSED, status: 'closed' }];
  await s.run();
  assert.ok(!(await everything()).includes(CLOSED));
});
