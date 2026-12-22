import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReviewHandlers } from '../../src/review/handlers.js';
import { REASONS, REASONS_FOR, accept, decide } from '../../src/review/review.js';
import { sweepGaps } from '../../src/gaps/sweep.js';
import { createStore } from '../../src/storage/documents.js';
import { loadRegister } from '../../src/register/loadRegister.js';
import { DEMO_REGISTER, demoRevE } from '../../src/demo/register.js';
import { checkProof, plainNumber } from '../../src/rules/proof.js';
import { sqliteSql } from '../storage/sqlite.js';
import { OTHER, PROJECT, enable } from '../project.js';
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
  // What the app finds in Jira. HR-9 and 999 exist; the OPS project is there; everything else is not.
  const jira = { bulk: 0, issues: ['HR-9', '999'], projects: ['OPS'], down: false, apps: [], project: {}, reporter: { accountId: 'reporter', displayName: 'Rita' }, shared: [{ accountId: 'sam-1', displayName: 'Sam' }, { accountId: 'sam-2', displayName: 'Sam 2' }] };
  const api = {
    asApp: () => ({
      requestJira: async (path, options) => {
        if (jira.down) return { ok: false, status: 503 };
        if (path.endsWith('/bulkfetch')) {
          const ids = JSON.parse(options.body).issueIdsOrKeys;
          return { ok: true, json: async () => ({ issues: ids.filter((id) => jira.issues.includes(id)).map((id) => ({ id, key: id, fields: { project: jira.project[id] ?? PROJECT } })) }) };
        }
        const project = /projectKey=(\w+)/.exec(path)[1];
        return jira.projects.includes(project)
          ? { ok: true, json: async () => ({ permissions: { BROWSE_PROJECTS: { havePermission: true } } }) } : { ok: false, status: 404 };
      },
    }),
    asUser: () => ({
      requestJira: async (path, options) => {
        const projectOf = (id) => jira.project[id] ?? PROJECT;
        if (path.endsWith('/bulkfetch')) {
          jira.bulk += 1;
          // HR-9 is a work order this person cannot browse.
          const ids = JSON.parse(options.body).issueIdsOrKeys.filter((id) => !/^(HR-9|OPS-.*|999|555)$/.test(id));
          return { ok: true, json: async () => ({ issues: ids.map((id) => ({ id, key: id, fields: { project: projectOf(id) } })) }) };
        }
        const issue = /\/issue\/(\d+)\?fields=project/.exec(path)?.[1];
        if (issue) return { ok: true, json: async () => ({ fields: { project: projectOf(issue) } }) };
        // HR-9 is a work order this person cannot browse.
        const granted = /issueKey=(HR-9|OPS-)|issueId=(999|555)/.test(path) ? [] : who.permissions;
        if (path.includes('/api/3/user?')) return jira.apps.some((id) => path.endsWith(id)) ? { ok: true, json: async () => ({ accountType: 'app' }) } : { ok: false, status: 404 };
        if (path.includes('/servicedeskapi/')) {
          if (jira.shareDown && path.includes(jira.shareDown)) return { ok: false, status: 500 };
          const start = Number(/start=(\d+)/.exec(path)?.[1]);
          return { ok: true, json: async () => (path.includes('/participant')
            ? { values: jira.shared.slice(start, start + 2), isLastPage: start + 2 >= jira.shared.length } : { reporter: jira.reporter }) };
        }
        return { ok: true, json: async () => ({ permissions: Object.fromEntries(who.permissions.map((p) => [p, { havePermission: true }])) }) };
      },
    }),
  };
  const store = createStore(sqliteSql(), () => 1);
  await enable(store);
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
  const call = (name, payload = {}) => h[name]({ payload, context: { accountId: who.accountId, extension: { issue: { id: who.issueId ?? '10031', key: who.issueKey ?? 'WO-31' } } } });
  const record = async () => (await store.get('evidence', who.issueKey ?? 'WO-31')) ?? store.get('evidence', 'WO-31');
  const decide = async (itemId, decision, reason) => call('decide', { itemId, decision, reason, version: (await record()).version });
  const open = async () => (await store.list('gap')).items.filter((g) => g.body.status === 'open').map((g) => g.id);
  // Ticks every open gap unless told which.
  const close = async (gapIds) => call('close', { version: (await record()).version, gapIds: gapIds ?? await open() });
  const acceptAll = async () => { for (const id of Object.keys(claims())) await decide(id, 'accept'); };
  const gap = async () => (await store.list('gap')).items[0];
  const openGap = () => call('openGap', { type: 'impairment', actual: 'Zone 3 valve closed' });
  return { who, jira, store, clock, call, record, decide, close, acceptAll, gap, openGap };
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
  for (const name of ['decide', 'returnRevision', 'allowUploads', 'close', 'setOutcome', 'setAccount', 'openFieldRecord', 'openGap', 'attest', 'addReading', 'addEvent', 'fieldChange']) {
    await assert.rejects(s.call(name), /permission/, name);
  }
  const view = await s.call('reviewLoad');
  assert.equal(view.record.items[0].url, null);
  assert.deepEqual(view.people, []);
});

test('only someone who may edit gets the certificate numbers that were sent', async () => {
  const s = await site();
  const { body, version } = await s.store.get('evidence', 'WO-31');
  const certificate = { type: 'sprinkler-fitter', number: 'SF-77', issuer: 'Board', expires: '2027-01-01' };
  await s.store.save('evidence', 'WO-31', { ...body, claims: { ...body.claims, 'valve-photo': { ...body.claims['valve-photo'], certificate } } }, version);
  const checked = await s.store.get('evidence', 'WO-31');
  const checks = [
    { code: 'C9', level: 'reject', itemId: null, text: 'Sam: certificate SF-77 expires 2026-12-01.' },
    { code: 'C8', level: 'flag', itemId: 'valve-photo', text: 'Certificate SF-77 is also on another.' },
    { code: 'C2', level: 'reject', itemId: 'valve-photo', text: 'File reused on HR-9.' },
    { code: 'C3', level: 'flag', itemId: 'valve-photo', text: 'Photo looks like one on WO-12 (sample history).' },
  ];
  await s.store.save('evidence', 'WO-31', { ...checked.body, result: { verdict: 'reject', checks } }, checked.version);
  const all = await s.call('reviewLoad');
  assert.deepEqual([all.record.checks[0].text, ...all.record.items[0].checks.map((c) => c.text)], checks.map((c) => c.text));
  s.who.permissions = ['BROWSE_PROJECTS'];
  const view = await s.call('reviewLoad');
  assert.doesNotMatch(JSON.stringify(view), /SF-77|HR-9|WO-12/);
  assert.deepEqual(view.record.items[0].checks.slice(1).map((c) => c.text), ['File reused on another work order.', 'Photo looks like one on another work order.']);
  assert.match(view.record.checks[0].text, /^A certificate problem/);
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
  assert.equal(opened[0].coordinatorId, 'priya');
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
  assert.equal((await s.store.list('update')).items[0].body.timeZone, 'Europe/London');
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

test('an editor makes the first account link; only a Jira administrator changes one', async () => {
  const s = await site();
  const { body, version } = await s.store.get('pack', '10031');
  await s.store.save('pack', '10031', { ...body, details: { ...body.details, people: ['P-SAM'] } }, version);
  await s.store.save('people', 'main', { people: [{ id: 'P-SAM', name: 'Sam' }] }, 0);
  const link = (accountId) => s.call('setAccount', { personId: 'P-SAM', accountId });
  const linked = async () => (await s.store.get('people', 'main')).body.people[0].accountId;
  assert.equal((await link('sam-1')).isAdmin, false);
  assert.match((await link('sam-2')).error, /Only a Jira administrator/);
  assert.equal(await linked(), 'sam-1');
  assert.equal((await link('sam-1')).error, undefined);
  s.who.permissions.push('ADMINISTER_PROJECTS');
  assert.match((await link('sam-2')).error, /Only a Jira administrator/);
  s.who.permissions.push('ADMINISTER');
  assert.equal((await link('sam-2')).isJiraAdmin, true);
  assert.equal(await linked(), 'sam-2');
});

test('only an account that can open the request can be linked, including a portal-only customer on a later page', async () => {
  const s = await site();
  const { body, version } = await s.store.get('pack', '10031');
  await s.store.save('pack', '10031', { ...body, details: { ...body.details, people: ['P-SAM'] } }, version);
  await s.store.save('people', 'main', { people: [{ id: 'P-SAM', name: 'Sam' }] }, 0);
  const CUSTOMER = 'qm:a713c8ea-1075-4e30-9d96-891a7d181739:5ad6d3581db05e2a66fa80b';
  s.jira.shared = [
    { accountId: 'a' }, { accountId: 'left', displayName: 'Left', active: false },
    { accountId: CUSTOMER, displayName: 'Sam Field', emailAddress: 'sam@field.example', active: true },
    { accountId: 'qm:x:9f3e', displayName: 'lee@field.example', emailAddress: 'lee@field.example', active: true },
  ];
  const { accounts } = await s.call('accounts');
  assert.deepEqual(accounts.map((a) => a.id), ['reporter', 'a', CUSTOMER, 'qm:x:9f3e']);
  assert.doesNotMatch(JSON.stringify(accounts), /@/, 'no e-mail address reaches the browser');

  const link = (accountId) => s.call('setAccount', { personId: 'P-SAM', accountId });
  for (const bad of ['stranger', 'left', '', undefined, null, {}]) assert.match((await link(bad)).error, /cannot open this request/);
  for (const part of ['/WO-31', '/participant?start=2']) {
    s.jira.shareDown = part;
    assert.match((await link(CUSTOMER)).error, /could not list/, part);
    assert.match((await s.call('accounts')).error, /could not list/, part);
  }
  s.jira.shareDown = null;
  assert.equal((await s.store.get('people', 'main')).version, 1, 'nothing was saved');
  const view = await link(CUSTOMER);
  assert.deepEqual([view.people[0].accountId, view.people[0].accountName], [CUSTOMER, 'Sam Field']);
  s.who.permissions = ['BROWSE_PROJECTS'];
  await assert.rejects(s.call('accounts'), /permission/);
  s.who.permissions = ['BROWSE_PROJECTS', 'EDIT_ISSUES', 'ADMINISTER_PROJECTS'];
  s.jira.apps = ['reporter'];
  assert.match((await link('reporter')).error, /belongs to an app/);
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

// Another work order on CV-3, run by a project administrator, with evidence sent.
async function nextOrder(s, { evidence = true } = {}) {
  await s.store.save('pack', '10040', { issueKey: 'WO-40', details: { assetKey: 'CV-3', timeZone: 'Europe/London' }, drawings: {} }, 0);
  if (evidence) {
    const { body } = await s.store.get('evidence', 'WO-31');
    await s.store.save('evidence', 'WO-40', { ...body, recordId: 'WO-40', issueId: '10040', status: 'submitted', claims: claims(), decisions: [], retired: [], gapId: null, closes: undefined }, 0);
  }
  Object.assign(s.who, { issueId: '10040', issueKey: 'WO-40', permissions: ['BROWSE_PROJECTS', 'EDIT_ISSUES', 'ADMINISTER_PROJECTS'] });
}
const strand = async (s, id, change) => {
  const { body, version } = await s.store.get('gap', id);
  await s.store.save('gap', id, { ...body, ...change }, version);
};

test('closed work takes no new gap, and says what to do', async () => {
  const s = await site();
  await s.acceptAll();
  await s.close();
  assert.match((await s.openGap()).error, /^This work is closed. Raise a new work order/);
  assert.equal((await s.store.list('gap')).items.length, 0);
});

test('closing covers exactly the gaps ticked, and is refused while one is neither ticked nor taken over', async () => {
  const s = await site();
  await s.openGap();
  await s.call('openGap', { type: 'bypass', actual: 'Bypass fitted' });
  await s.acceptAll();
  const { items } = await s.store.list('gap');
  const valve = items.find((g) => g.body.type === 'impairment').id;
  const bypass = items.find((g) => g.body.type === 'bypass').id;
  assert.match((await s.close([valve])).error, /Not ticked: Bypass fitted/);
  assert.match((await s.close([])).error, /Not ticked/);
  assert.equal((await s.record()).body.status, 'submitted');
  await nextOrder(s);
  const view = await s.call('takeOver', { gapId: bypass, reason: 'Bypass stays for the next job' });
  assert.equal(view.error, undefined);
  Object.assign(s.who, { issueId: '10031', issueKey: 'WO-31' });
  // Ticking a gap that is no longer this work order's does nothing to it.
  assert.equal((await s.close([valve, bypass])).record.status, 'accepted');
  assert.deepEqual([(await s.store.get('gap', valve)).body.status, (await s.store.get('gap', bypass)).body.status], ['closed', 'open']);
});

test('a gap or an owed update that appears while the work is being closed keeps the tag live', async () => {
  for (const late of ['gap', 'update', null]) {
    const s = await site();
    await s.openGap();
    await s.acceptAll();
    const ours = await s.gap();
    const save = s.store.save;
    // Lands after close has read its lists, while it saves the closure of its own gap.
    s.store.save = async (kind, id, body, version) => {
      if (kind === 'gap' && body.status === 'closed') {
        if (late === 'gap') await save('gap', 'GAP-late', { ...ours.body, issueId: '77', workOrderKey: 'WO-77' }, 0);
        if (late === 'update') await save('update', 'AB-late', { status: 'open', issueId: '10031', workOrderKey: 'WO-31', number: 'FP-201' }, 0);
      }
      return save(kind, id, body, version);
    };
    const view = await s.close([ours.id]);
    assert.equal(view.record.status, 'accepted');
    assert.deepEqual((await s.record()).body.retired, late ? [] : ['N1'], String(late));
    s.store.save = save;
    // The hourly run reads for itself: the tag stays while the item is open, and goes once it is closed.
    await sweepGaps(s.store, s.clock.at);
    assert.deepEqual((await s.record()).body.retired, late ? [] : ['N1'], String(late));
    if (!late) continue;
    const [kind, id] = late === 'gap' ? ['gap', 'GAP-late'] : ['update', 'AB-late'];
    const row = await s.store.get(kind, id);
    await s.store.save(kind, id, { ...row.body, status: 'closed' }, row.version);
    await sweepGaps(s.store, s.clock.at);
    assert.deepEqual((await s.record()).body.retired, ['N1']);
  }
});

test('a closure that failed halfway can be finished, and closes nothing else', async () => {
  const s = await site();
  await s.openGap();
  await s.acceptAll();
  const save = s.store.save;
  s.store.save = async (kind, ...rest) => { if (kind === 'gap') throw new Error('down'); return save(kind, ...rest); };
  await assert.rejects(s.close(), /down/);
  s.store.save = save;
  const id = (await s.gap()).id;
  await save('gap', 'GAP-late', { ...(await s.gap()).body }, 0);
  assert.deepEqual((await s.call('reviewLoad')).gaps.map((g) => g.unfinished).sort(), [false, true]);
  await s.close([id, 'GAP-late']);
  assert.equal((await s.store.get('gap', id)).body.status, 'closed');
  assert.equal((await s.store.get('gap', 'GAP-late')).body.status, 'open');
});

test('a gap is taken over only from a work order confirmed gone, with the matching reason otherwise', async () => {
  const s = await site();
  await s.openGap();
  const { id, body: before } = await s.gap();
  await strand(s, id, { issueId: '555', workOrderKey: 'OPS-7', escalations: [{ cause: 'x', text: 'late', at: before.openedAt }] });
  await nextOrder(s);
  const take = (reason = 'OPS-7 was deleted') => s.call('takeOver', { gapId: id, reason });

  assert.match((await take(' ')).error, /reason/);
  s.who.permissions.pop();
  assert.match((await take()).error, /Only a project administrator/);
  assert.deepEqual((await s.call('reviewLoad')).gaps, [{ type: 'impairment', hidden: true }]);
  s.who.permissions.push('ADMINISTER_PROJECTS');
  assert.equal((await s.call('reviewLoad')).gaps[0].id, id);
  s.jira.issues.push('555');
  assert.match((await take()).error, /still exists, but you cannot see it/);
  s.jira.issues.pop();
  s.jira.projects = [];
  assert.match((await take()).error, /could not confirm/);
  s.jira.projects = ['OPS'];
  s.jira.down = true;
  assert.match((await take()).error, /could not confirm/);
  s.jira.down = false;
  assert.equal((await s.store.get('gap', id)).body.issueId, '555');

  const view = await take();
  assert.equal(view.error, undefined);
  assert.equal(view.gaps[0].own, true);
  const { body } = await s.store.get('gap', id);
  assert.deepEqual([body.status, body.issueId, body.workOrderKey, body.openedAt], ['open', '10040', 'WO-40', before.openedAt]);
  assert.deepEqual(body.limits, before.limits);
  assert.equal(body.escalations.length, 1);
  assert.deepEqual(body.takeovers, [{ by: 'priya', at: '2026-12-22T09:00:00.000Z', reason: 'OPS-7 was deleted', from: { issueId: '555', workOrderKey: 'OPS-7' } }]);
  assert.match((await take()).error, /already belongs/);
});

test('a gap stays with a work order that is still being worked on, and never goes to one that is closed', async () => {
  const s = await site();
  await s.openGap();
  const { id } = await s.gap();
  const { body, version } = await s.store.get('evidence', 'WO-31');
  await s.store.save('evidence', 'WO-31', { ...body, status: 'open' }, version);
  await nextOrder(s);
  const take = () => s.call('takeOver', { gapId: id, reason: 'x' });
  assert.match((await take()).error, /Close the gap there/);
  await strand(s, id, { assetKey: 'HV-7' });
  assert.match((await take()).error, /not open on this asset/);
  await strand(s, id, { assetKey: 'CV-3' });
  await s.acceptAll();
  await s.close([]);
  assert.match((await take()).error, /could never close the gap/);
});

// Every way a gap can come to be open on a work order. Each one must end closed.
const ways = {
  'before the field record is opened': async (s) => {
    const { body, version } = await s.record();
    const get = s.store.get;
    s.store.get = async (kind, id) => (kind === 'evidence' ? null : get(kind, id));
    await s.openGap();
    s.store.get = get;
    await s.store.save('evidence', 'WO-31', body, version);
  },
  'while evidence is waiting for review': (s) => s.openGap(),
  'as a second and third gap': async (s) => { await s.openGap(); await s.openGap(); await s.openGap(); },
  'with the work order details later moved to another asset': async (s) => {
    await s.openGap();
    const { body, version } = await s.store.get('pack', '10031');
    await s.store.save('pack', '10031', { ...body, details: { ...body.details, assetKey: 'HV-7' } }, version);
  },
  'saved before issue ids were stored': async (s) => { await s.openGap(); await strand(s, (await s.gap()).id, { issueId: undefined }); },
  'by takeover from a deleted work order': async (s) => {
    await s.openGap();
    const { id } = await s.gap();
    await strand(s, id, { issueId: undefined, workOrderKey: 'OPS-7' });
    await nextOrder(s);
    assert.equal((await s.call('takeOver', { gapId: id, reason: 'deleted' })).error, undefined);
  },
  'after the work was closed, before that was refused': async (s) => {
    await s.acceptAll();
    await s.close();
    await s.store.save('gap', 'GAP-old', {
      type: 'temporary-repair', assetKey: 'CV-3', workOrderKey: 'WO-31', timeZone: 'Europe/London', actual: 'Clamp', limits: fire.limits,
      status: 'open', openedAt: '2026-12-22T08:00:00Z', attestations: [], readings: [], events: [], escalations: [],
    }, 0);
    await nextOrder(s);
    assert.equal((await s.call('reviewLoad')).gaps[0].canTakeOver, true);
    assert.equal((await s.call('takeOver', { gapId: 'GAP-old', reason: 'WO-31 is closed' })).error, undefined);
  },
};
for (const [name, open] of Object.entries(ways)) {
  test(`a gap can be closed when it was opened ${name}`, async () => {
    const s = await site();
    await open(s);
    const own = (await s.call('reviewLoad')).gaps.filter((g) => g.own).map((g) => g.id);
    assert.ok(own.length);
    await s.acceptAll();
    assert.equal((await s.close(own)).record?.status, 'accepted');
    assert.ok((await s.store.list('gap')).items.every((g) => g.body.status === 'closed'));
  });
}

test('after an automatic rejection the outcome can change, unless an item is accepted', async () => {
  const s = await site();
  const { body, version } = await s.record();
  const seenPhotos = [{ sha256: HASH, dhash: '0'.repeat(16) }];
  await s.store.save('evidence', 'WO-31', { ...body, status: 'rejected', retired: ['N0'], seenPhotos }, version);
  const change = async () => s.call('setOutcome', { outcome: 'accepted-as-is', version: (await s.record()).version });
  assert.equal((await change()).error, undefined);
  const after = (await s.record()).body;
  assert.deepEqual([after.status, after.outcome, after.claims, after.result], ['open', 'accepted-as-is', {}, null]);
  assert.deepEqual([after.seenPhotos, after.retired, after.tag.nonce], [seenPhotos, ['N0'], 'N1']);

  const t = await site();
  await t.decide('attest', 'accept');
  const kept = await t.record();
  await t.store.save('evidence', 'WO-31', { ...kept.body, status: 'rejected' }, kept.version);
  assert.match((await t.call('setOutcome', { outcome: 'accepted-as-is', version: kept.version + 1 })).error, /cannot change/);
});

test('returning for a revision starts the upload count again, but never for someone who uploads', async () => {
  for (const [who, left] of [['priya', 0], ['sam', 50]]) {
    const s = await site({ demoMode: true });
    const { body, version } = await s.record();
    await s.store.save('evidence', 'WO-31', { ...body, grants: 50 }, version);
    for (const id of Object.keys(claims())) await s.decide(id, 'reject', { attest: 'incomplete', 'drain-pressure': 'out-of-range' }[id] ?? 'unclear');
    s.who.accountId = who;
    await s.call('returnRevision', { version: (await s.record()).version });
    assert.deepEqual([(await s.record()).body.status, (await s.record()).body.grants], ['returned', left], who);
  }
});

test('when uploads run out before anything can be reviewed, only someone who does not upload can allow more', async () => {
  const s = await site({ demoMode: true });
  const set = async (change) => { const { body, version } = await s.record(); await s.store.save('evidence', 'WO-31', { ...body, ...change }, version); };
  const allow = async () => s.call('allowUploads', { version: (await s.record()).version });
  await set({ status: 'rejected', grants: 49 });
  assert.match((await allow()).error, /still has uploads left/);
  // Sam is named but did not send the last submission; that must not help.
  await set({ grants: 50, submitterId: 'lee', claims: {} });
  assert.equal((await s.call('reviewLoad')).record.uploadsUsedUp, true);
  s.who.accountId = 'sam';
  assert.match((await allow()).error, /someone else has to/);
  assert.equal((await s.record()).body.grants, 50);
  s.who.accountId = 'priya';
  assert.equal((await allow()).record.uploadsUsedUp, false);
  assert.equal((await s.record()).body.grants, 0);
});

test('an administrator of a project that is off reaches nothing: no names, no link, no gap', async () => {
  const s = await site();
  await s.store.save('people', 'main', { people: [{ id: 'P-SAM', name: 'Sam', accountId: 'sam' }] }, 0);
  await s.openGap();
  const kinds = ['pack', 'people', 'gap', 'evidence', 'update'];
  const all = async () => JSON.stringify(await Promise.all(kinds.map((kind) => s.store.list(kind))));
  const before = await all();
  Object.assign(s.who, { issueId: '90', issueKey: 'MINE-1', permissions: ['BROWSE_PROJECTS', 'EDIT_ISSUES', 'ADMINISTER_PROJECTS'] });
  s.jira.project[90] = OTHER;
  const calls = ['reviewLoad', 'accounts', 'setAccount', 'openFieldRecord', 'openGap', 'takeOver', 'decide', 'returnRevision', 'allowUploads',
    'close', 'setOutcome', 'attest', 'addReading', 'addEvent', 'fieldChange'];
  for (const name of calls) {
    const payload = { personId: 'P-SAM', accountId: 'sam-1', type: 'impairment', actual: 'x', gapId: (await s.gap()).id, reason: 'x', projectId: PROJECT.id };
    await assert.rejects(s.call(name, payload), { message: 'Catena is off in this space.' }, name);
  }
  assert.equal(await all(), before);
});

test('a gap on the same asset stays hidden and untouched while its own work order is in a project that is off', async () => {
  const s = await site();
  await s.openGap();
  const { id, body } = await s.gap();
  const { version } = await s.store.get('gap', id);
  await s.store.save('gap', id, { ...body, issueId: '77', workOrderKey: 'WO-77' }, version);
  const limitId = fire.limits.find((l) => l.type === 'condition').id;
  assert.equal((await s.call('reviewLoad')).gaps[0].actual, 'Zone 3 valve closed');
  s.jira.project[77] = OTHER;
  const [gap] = (await s.call('reviewLoad')).gaps;
  assert.deepEqual(gap, { type: 'impairment', hidden: true, off: true }, 'says why, and names neither the project nor the work order');
  assert.match((await s.call('attest', { gapId: id, limitId, answer: 'yes' })).error, /not open on this asset/);
  // The same for someone who cannot see that work order: 999 is hidden from this person.
  const { body: moved, version: next } = await s.store.get('gap', id);
  const last = await s.store.save('gap', id, { ...moved, issueId: '999' }, next);
  s.jira.project[999] = OTHER;
  assert.deepEqual((await s.call('reviewLoad')).gaps, [{ type: 'impairment', hidden: true, off: true }]);
  s.jira.project[999] = PROJECT;
  assert.deepEqual((await s.call('reviewLoad')).gaps, [{ type: 'impairment', hidden: true }]);
  await s.store.save('gap', id, moved, last);
  s.jira.project[77] = PROJECT;
  assert.equal((await s.call('attest', { gapId: id, limitId, answer: 'yes' })).error, undefined);
});

test('a gap id that could never exist gets the same clear refusal, and a reading must be a plain number', async () => {
  const s = await site();
  s.who.permissions.push('ADMINISTER_PROJECTS');
  for (const gapId of ['GAP-', 'GAP-../x', 'GAP-\u0000', `GAP-${'x'.repeat(200)}`, 'x', null, ['GAP-1']]) {
    assert.match((await s.call('attest', { gapId, limitId: 'fire-watch', answer: 'yes' })).error, /not open on this asset/);
    assert.match((await s.call('takeOver', { gapId, reason: 'x' })).error, /not open on this asset/);
  }
  for (const good of ['62', ' 62.5 ', '-3', 62]) assert.equal(plainNumber(good), Number(good));
  for (const bad of ['0x40', '6e1', '1,5', 'Infinity', '.5', '5.', '+5', '', ' ', null, true, [5]]) assert.ok(Number.isNaN(plainNumber(bad)), String(bad));
});

test('gaps of other work orders are looked up together: one question to Jira, and few reads', async () => {
  const s = await site();
  s.who.permissions.push('ADMINISTER_PROJECTS');
  await s.openGap();
  const { body } = await s.gap();
  for (let i = 0; i < 30; i += 1) {
    const [id, key] = [String(5000 + i), `WO-${5000 + i}`];
    // Every third gap was saved before ids were stored, and its work order has moved since.
    const old = i % 3 === 0;
    await s.store.save('pack', id, { issueKey: old ? `NEW-${i}` : key, formerKeys: old ? [key] : [] }, 0);
    await s.store.save('evidence', key, { issueId: id, status: i % 2 ? 'accepted' : 'open' }, 0);
    await s.store.save('gap', `GAP-${id}`, { ...body, issueId: old ? undefined : id, workOrderKey: key }, 0);
  }
  s.jira.bulk = 0;
  const reads = [];
  for (const name of ['get', 'getMany', 'list']) {
    const real = s.store[name];
    s.store[name] = (...args) => { reads.push(`${name} ${args[0]}`); return real(...args); };
  }
  const { gaps } = await s.call('reviewLoad');
  assert.deepEqual([gaps.length, gaps.filter((g) => g.hidden).length], [31, 0]);
  assert.deepEqual(gaps.filter((g) => g.canTakeOver).map((g) => g.id), Array.from({ length: 15 }, (_, i) => `GAP-${5001 + i * 2}`));
  assert.equal(s.jira.bulk, 1);
  assert.equal(reads.length, new Set(reads).size, `each is read once: ${reads}`);
  assert.ok(reads.length <= 9, String(reads.length));
});
