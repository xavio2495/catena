import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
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
const cert = { type: 'sprinkler-fitter', number: 'SF-77', issuer: 'Board of Dana', expires: '2027-12-31' };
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
    overrides: [{ by: id, at: at(6), reason: 'ok', isAdmin: true, covers: ['people|["P-1-certificate SF-77 expires 2026-01-01"]', 'people|["P-2-has no certificate"]'] }],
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
      cert: { itemId: 'cert', objectKey: 'f/cert', sha256: 'bb', submittedBy: id, receivedAt: at(10), certificate: { number: 'SF-77', issuer: 'Board of Dana', expires: '2027-12-31', personId: 'P-1' } },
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
  for (const gone of [CLOSED, 'Dana', 'Fox', 'SF-77', 'f/cert', 'f/earlier-cert']) assert.ok(!all.includes(gone), gone);
  for (const kept of [ACTIVE, 'Ben Hill', 'FW-2', 'f/photo', 'P-2-has no certificate', 'Photo looks like', '"transition"']) assert.ok(all.includes(kept), kept);
  assert.deepEqual(s.deleted.toSorted(), ['f/cert', 'f/earlier-cert']);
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
