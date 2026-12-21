import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReviewHandlers } from '../../src/review/handlers.js';
import { REASONS, REASONS_FOR, accept, decide } from '../../src/review/review.js';
import { sweepGaps } from '../../src/gaps/sweep.js';
import { createStore } from '../../src/storage/documents.js';
import { loadRegister } from '../../src/register/loadRegister.js';
import { DEMO_REGISTER, demoRevE } from '../../src/demo/register.js';
import { checkProof } from '../../src/rules/proof.js';
import { sqliteSql } from '../storage/sqlite.js';
import { fire, snapshot } from '../rules/fixtures.js';

const route = (parts, ...values) => parts.reduce((s, p, i) => s + values[i - 1] + p);
const HASH = 'a'.repeat(64);
const claims = () => ({
  'valve-photo': { itemId: 'valve-photo', objectKey: 'evidence/WO-31/x', sha256: HASH, dhash: '0'.repeat(16), tagNonce: 'N1', receivedAt: '2026-12-22T11:00:00Z' },
  'drain-pressure': { itemId: 'drain-pressure', value: '62', unit: 'psi', receivedAt: '2026-12-22T11:00:00Z' },
  attest: { itemId: 'attest', text: 'Sam', by: 'sam', at: '2026-12-22T11:00:00Z', receivedAt: '2026-12-22T11:00:00Z' },
});

async function site({ demoMode = false, openRecord } = {}) {
  const who = { accountId: 'priya', permissions: ['BROWSE_PROJECTS', 'EDIT_ISSUES'] };
  const api = {
    asUser: () => ({
      requestJira: async (path) => {
        // HR-9 is a work order this person cannot browse.
        const granted = /issueKey=HR-9|issueId=999/.test(path) ? [] : who.permissions;
        if (path.includes('/user?')) return { ok: true, json: async () => ({ accountType: 'atlassian', active: true }) };
        return { ok: true, json: async () => ({ permissions: Object.fromEntries(granted.map((p) => [p, { havePermission: true }])) }) };
      },
    }),
  };
  const store = createStore(sqliteSql());
  const clock = { at: '2026-12-22T09:00:00Z' };
  await loadRegister(store, DEMO_REGISTER, '2026-12-22');
  await store.save('pack', '10031', { details: { assetKey: 'CV-3', timeZone: 'Europe/London' }, drawings: { 'FP-201': 'C' } }, 0);
  await store.save('evidence', 'WO-31', {
    recordId: 'WO-31', assetKey: 'CV-3', outcome: 'restored', status: 'submitted', submitterId: 'sam',
    people: [{ id: 'sam', name: 'Sam', role: 'technician', certificates: [] }],
    tag: { nonce: 'N1', printedAt: '2026-12-22T09:00:00Z' }, retired: [], claims: claims(), decisions: [], gapId: null,
    result: { verdict: 'ok', checks: [] },
  }, 0);
  const h = createReviewHandlers({
    api, route, store, pack: fire, demoMode, openRecord, now: () => new Date(clock.at),
    fos: { createDownloadUrl: async (key) => ({ url: `https://files.example/${key}` }) },
  });
  const call = (name, payload = {}) => h[name]({ payload, context: { accountId: who.accountId, extension: { issue: { id: '10031', key: who.issueKey ?? 'WO-31' } } } });
  const record = async () => (await store.get('evidence', 'WO-31'));
  const decide = async (itemId, decision, reason) => call('decide', { itemId, decision, reason, version: (await record()).version });
  const close = async () => call('close', { version: (await record()).version });
  const acceptAll = async () => { for (const id of Object.keys(claims())) await decide(id, 'accept'); };
  const gap = async () => (await store.list('gap')).items[0];
  const openGap = () => call('openGap', { type: 'impairment', actual: 'Zone 3 valve closed' });
  return { who, store, clock, call, record, decide, close, acceptAll, gap, openGap };
}

test('closing needs a decision on every item, then closes the gap and retires the tag', async () => {
  const s = await site();
  await s.openGap();
  assert.equal((await s.record()).body.gapId, (await s.gap()).id);
  await s.decide('valve-photo', 'accept');
  assert.match((await s.close()).error, /Every item/);
  assert.equal((await s.gap()).body.status, 'open');
  await s.acceptAll();
  const view = await s.close();
  assert.equal(view.record.status, 'accepted');
  const { body } = await s.gap();
  assert.equal(body.status, 'closed');
  assert.deepEqual([body.closure.outcome, body.closure.by], ['restored', 'priya']);
  assert.deepEqual((await s.record()).body.retired, ['N1']);
});

test('the submitter cannot review, except in demo mode where it is labelled', async () => {
  const s = await site();
  s.who.accountId = 'sam';
  assert.match((await s.decide('attest', 'accept')).error, /someone else/);
  const demo = await site({ demoMode: true });
  demo.who.accountId = 'sam';
  const view = await demo.decide('attest', 'accept');
  assert.equal(view.record.items.find((i) => i.id === 'attest').decision.simulated, true);
});

test('return as rev 2 reopens only rejected items, with fixed text, and accepted items pass the next check', async () => {
  const s = await site();
  await s.decide('valve-photo', 'reject', 'tag-not-visible');
  await s.decide('drain-pressure', 'accept');
  await s.decide('attest', 'accept');
  const view = await s.call('returnRevision', { version: (await s.record()).version });
  assert.equal(view.record.revision, 2);
  const { body } = await s.record();
  assert.deepEqual(Object.keys(body.claims).sort(), ['attest', 'drain-pressure']);
  assert.match(body.result.checks[0].text, /^The tag cannot be read/);

  const resent = { ...claims()['valve-photo'], sha256: 'b'.repeat(64) };
  const result = checkProof({
    recordId: 'WO-31', outcome: 'restored', window: snapshot().workOrder.window, timeZone: 'Europe/London',
    submitterId: 'sam', people: snapshot().people.items, tag: body.tag, previous: body.decisions,
    seen: { photos: [], certificates: [] }, items: [...Object.values(body.claims), resent],
  }, fire);
  assert.equal(result.verdict, 'ok', JSON.stringify(result.checks));
});

test('a rejection needs a reason, and a stale screen is told to reload', async () => {
  const s = await site();
  assert.match((await s.decide('attest', 'reject', 'because')).error, /reason/);
  const { version } = await s.record();
  await s.decide('attest', 'accept');
  assert.match((await s.call('decide', { itemId: 'valve-photo', decision: 'accept', version })).error, /Someone else changed/);
});

test('every change needs edit permission', async () => {
  const s = await site();
  s.who.permissions = ['BROWSE_PROJECTS'];
  for (const name of ['decide', 'returnRevision', 'close', 'setOutcome', 'setAccount', 'openFieldRecord', 'openGap', 'attest', 'addReading', 'addEvent', 'fieldChange']) {
    await assert.rejects(s.call(name), /permission/, name);
  }
  const view = await s.call('reviewLoad');
  assert.equal(view.record.items[0].url, null);
});

test('a "No" escalates at once and once; the hourly run records a missed confirmation once', async () => {
  const s = await site();
  await s.openGap();
  const id = (await s.gap()).id;
  await s.call('attest', { gapId: id, limitId: 'fire-watch', answer: 'no' });
  assert.equal((await s.gap()).body.escalations.length, 1);
  await sweepGaps(s.store, '2026-12-22T10:00:00Z');
  assert.equal((await s.gap()).body.escalations.length, 1);

  const late = await site();
  await late.openGap();
  assert.deepEqual(await sweepGaps(late.store, '2026-12-22T12:00:00Z'), { escalated: 0 });
  assert.deepEqual(await sweepGaps(late.store, '2026-12-22T18:00:00Z'), { escalated: 1 });
  assert.deepEqual(await sweepGaps(late.store, '2026-12-22T19:00:00Z'), { escalated: 0 });
});

test('a field record carries the named people who have an account, and needs at least one', async () => {
  const opened = [];
  const s = await site({ openRecord: async (_, input) => opened.push(input) });
  const stored = await s.store.get('pack', '10031');
  const window = { start: '2026-12-22T10:00:00Z', end: '2026-12-22T16:00:00Z' };
  await s.store.save('pack', '10031', { ...stored.body, details: { ...stored.body.details, window, people: ['P-SAM', 'P-LEE'] } }, stored.version);
  const person = { id: 'P-SAM', name: 'Sam', role: 'technician', certificates: [] };
  const lee = { id: 'P-LEE', name: 'Lee', role: 'fire-watch', certificates: [] };
  await s.store.save('people', 'main', { people: [person, lee] }, 0);
  s.store.get = ((get) => async (kind, id) => (kind === 'evidence' ? null : get(kind, id)))(s.store.get);
  assert.match((await s.call('openFieldRecord', { outcome: 'restored' })).error, /at least one named person/);
  await s.store.save('people', 'main', { people: [{ ...person, accountId: 'acc-sam' }, lee] }, 1);
  await s.call('openFieldRecord', { outcome: 'restored' });
  assert.equal(opened[0].requestKey, 'WO-31');
  assert.deepEqual(opened[0].people.map((p) => p.id), ['acc-sam']);
});

test('a closing event cannot be recorded by hand', async () => {
  const s = await site();
  await s.openGap();
  const out = await s.call('addEvent', { gapId: (await s.gap()).id, limitId: 'restoration' });
  assert.match(out.error, /accepting the evidence/);
});

test('a cut-short list makes the hourly run fail', async () => {
  const s = await site();
  const list = s.store.list;
  s.store.list = async (kind) => ({ ...(await list(kind)), truncated: kind === 'gap' });
  await assert.rejects(sweepGaps(s.store, '2026-12-22T12:00:00Z'), /cut short/);
});

test('a field change stays owed, keeps the tag live, and Rev E closes it', async () => {
  const s = await site();
  const view = await s.call('fieldChange', { number: 'fp-201', note: 'Two heads moved' });
  assert.equal(view.updates[0].dueDate, '2027-01-21');
  assert.match((await s.call('fieldChange', { number: 'FP-201', note: 'again' })).error, /already owed/);
  await s.acceptAll();
  await s.close();
  assert.deepEqual((await s.record()).body.retired, []);
  await loadRegister(s.store, demoRevE('2026-12-23'), '2026-12-23');
  await sweepGaps(s.store, '2026-12-23T09:00:00Z');
  assert.deepEqual((await s.record()).body.retired, ['N1']);
});

test('a person cannot review an item they sent, even after someone else sent a later one', async () => {
  const s = await site();
  const { version, body } = await s.record();
  const claimsNow = { ...body.claims, 'drain-pressure': { ...body.claims['drain-pressure'], submittedBy: 'priya' } };
  await s.store.save('evidence', 'WO-31', { ...body, claims: claimsNow }, version);
  assert.match((await s.decide('drain-pressure', 'accept')).error, /someone else/);
  assert.equal((await s.decide('valve-photo', 'accept')).error, undefined);
});

test('a gap from a work order the viewer cannot browse shows only its type, and takes no entries', async () => {
  const s = await site();
  await s.openGap();
  const { id, version, body } = await s.gap();
  await s.store.save('gap', id, { ...body, issueId: undefined, workOrderKey: 'HR-9' }, version);
  assert.deepEqual((await s.call('reviewLoad')).gaps, [{ type: 'impairment', hidden: true }]);
  await s.store.save('gap', id, { ...body, issueId: '999' }, version + 1);
  const view = await s.call('reviewLoad');
  assert.deepEqual(view.gaps, [{ type: 'impairment', hidden: true }]);
  assert.match((await s.call('attest', { gapId: id, limitId: 'fire-watch', answer: 'yes' })).error, /not open/);
});

test('a rejection reason must belong to the kind of item, and every kind in the pack has one', async () => {
  const s = await site();
  assert.match((await s.decide('drain-pressure', 'reject', 'tag-not-visible')).error, /fits this item/);
  assert.match((await s.decide('valve-photo', 'reject', 'out-of-range')).error, /fits this item/);
  assert.equal((await s.decide('drain-pressure', 'reject', 'out-of-range')).error, undefined);
  for (const def of Object.values(fire.recipes).flat()) {
    assert.ok(REASONS_FOR[def.kind]?.length, def.kind);
    for (const id of REASONS_FOR[def.kind]) assert.ok(REASONS[id], id);
  }
});

test('someone linked after the record was opened is shown as left out of it', async () => {
  const s = await site();
  const { body, version } = await s.store.get('pack', '10031');
  await s.store.save('pack', '10031', { ...body, details: { ...body.details, people: ['P-SAM', 'P-LEE'] } }, version);
  await s.store.save('people', 'main', { people: [{ id: 'P-SAM', name: 'Sam', accountId: 'sam' }, { id: 'P-LEE', name: 'Lee', accountId: 'lee' }] }, 0);
  assert.deepEqual((await s.call('reviewLoad')).people.map((p) => p.leftOut), [false, true]);
});

test('with demo mode off, a self-review or evidence on the demo clock from before no longer counts', () => {
  const recipe = [{ id: 'attest', kind: 'attestation', label: 'Attest' }];
  const record = { status: 'submitted', submitterId: 'sam', claims: { attest: { itemId: 'attest', text: 'Sam', by: 'sam' } }, decisions: [] };
  const as = (accountId, demoMode) => ({ accountId, at: '2026-12-22T12:00:00Z', demoMode });
  const accept1 = { itemId: 'attest', decision: 'accept' };
  const own = decide(record, recipe, accept1, as('sam', true)).record;
  assert.ok(accept(own, recipe, as('priya', true)).record);
  assert.match(accept(own, recipe, as('priya', false)).error, /Every item/);
  const again = decide(own, recipe, accept1, as('priya', false)).record;
  assert.equal(accept(again, recipe, as('priya', false)).record.status, 'accepted');

  const moved = { ...record, claims: { attest: { ...record.claims.attest, demoTime: true } } };
  assert.match(decide(moved, recipe, accept1, as('priya', false)).error, /demo clock/);
  const before = decide(moved, recipe, accept1, as('priya', true)).record;
  assert.match(accept(before, recipe, as('priya', false)).error, /Every item/);
  assert.ok(decide(before, recipe, { itemId: 'attest', decision: 'reject', reason: 'incomplete' }, as('priya', false)).record);
});

test('an editor makes the first account link; only a project administrator changes one', async () => {
  const s = await site();
  const { body, version } = await s.store.get('pack', '10031');
  await s.store.save('pack', '10031', { ...body, details: { ...body.details, people: ['P-SAM'] } }, version);
  await s.store.save('people', 'main', { people: [{ id: 'P-SAM', name: 'Sam' }] }, 0);
  const link = (accountId) => s.call('setAccount', { personId: 'P-SAM', accountId });
  const linked = async () => (await s.store.get('people', 'main')).body.people[0].accountId;
  assert.equal((await link('sam-1')).isAdmin, false);
  assert.match((await link('sam-2')).error, /Only a project administrator/);
  assert.equal(await linked(), 'sam-1');
  assert.equal((await link('sam-1')).error, undefined);
  s.who.permissions.push('ADMINISTER_PROJECTS');
  assert.equal((await link('sam-2')).isAdmin, true);
  assert.equal(await linked(), 'sam-2');
});

test('review goes on after the work order moves, and an owed update still keeps the tag live', async () => {
  const s = await site();
  await s.openGap();
  await s.call('fieldChange', { number: 'FP-201', note: 'Two heads moved' });
  const { body, version } = await s.store.get('pack', '10031');
  await s.store.save('pack', '10031', { ...body, issueKey: 'NEW-5', formerKeys: ['WO-31'] }, version);
  s.who.issueKey = 'NEW-5';
  assert.match((await s.call('fieldChange', { number: 'FP-201', note: 'again' })).error, /already owed/);
  await s.acceptAll();
  const view = await s.close();
  assert.equal(view.record.status, 'accepted');
  assert.equal(view.updates.length, 1);
  assert.equal((await s.gap()).body.status, 'closed');
  assert.deepEqual((await s.record()).body.retired, []);
  await loadRegister(s.store, demoRevE('2026-12-23'), '2026-12-23');
  await sweepGaps(s.store, '2026-12-23T09:00:00Z');
  assert.deepEqual((await s.record()).body.retired, ['N1']);
});
