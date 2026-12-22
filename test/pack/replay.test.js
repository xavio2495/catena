// Every release and limit case again, through the stored data and the handlers people really use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPackHandlers } from '../../src/pack/handlers.js';
import { createReviewHandlers } from '../../src/review/handlers.js';
import { sweepGaps } from '../../src/gaps/sweep.js';
import { createStore } from '../../src/storage/documents.js';
import { sqliteSql } from '../storage/sqlite.js';
import { PROJECT, enable } from '../project.js';
import { NOW, fire, snapshot } from '../rules/fixtures.js';
import { cases as releaseCases } from '../rules/release.cases.js';
import { siteTimes } from '../../src/rules/time.js';
import { OPEN, cases as limitCases } from '../rules/limits.cases.js';

const route = (parts, ...values) => parts.reduce((s, p, i) => s + values[i - 1] + p);
const reply = (body) => ({ ok: true, status: 200, json: async () => body });
const context = { accountId: 'priya', extension: { issue: { id: '10031', key: 'WO-31' } } };
const granted = Object.fromEntries(['BROWSE_PROJECTS', 'EDIT_ISSUES'].map((p) => [p, { havePermission: true }]));

// Not possible in stored data: the app's own readers never produce these.
const NOT_STORED = ['modified date, unchanged', 'modified date, changed', 'procedure with no version or date', 'register missing', 'gap source absent', 'stale source'];
// Opening the panel takes a new snapshot, which is the cure for these.
const REFRESHED = ['stale snapshot', 'demo clock jumps forward', 'demo clock jumps back', 'work order changed after snapshot'];

async function stored(s, now) {
  const store = createStore(sqliteSql());
  const { workOrder, timeZone } = s;
  const links = {};
  const drawings = (s.drawings.items ?? []).flatMap((d) => {
    links[d.number] = d.revision;
    const row = { number: d.number, assetKeys: ['CV-3'] };
    const current = d.currentRevision && { ...row, revision: d.currentRevision, status: 'issued' };
    return [current, d.revision !== d.currentRevision && { ...row, revision: d.revision, status: 'superseded' }].filter(Boolean);
  });
  if (s.drawings.state !== 'not-connected') await store.save('register', 'main', { drawings }, 0);
  const others = (s.certificateRegister ?? []).filter((c) => !s.people.items.some((p) => p.id === c.personId))
    .map((c) => ({ id: c.personId, name: c.personId, role: 'technician', certificates: [{ number: c.number }] }));
  await store.save('people', 'main', { people: [...s.people.items, ...others] }, 0);
  for (const { id, ...gap } of s.gaps.items ?? []) await store.save('gap', id, { openedAt: OPEN, limits: fire.limits, ...gap }, 0);
  const pages = s.procedure.items ?? [];
  await store.save('pack', '10031', {
    issueKey: 'WO-31', drawings: links, overrides: s.override ? [s.override] : [],
    procedure: Object.fromEntries(pages.map((p, i) => [String(i), { name: p.name, version: p.linkedVersion }])),
    details: { assetKey: 'CV-3', timeZone, window: workOrder.window, people: s.people.items.map((p) => p.id), updatedAt: workOrder.updatedAt },
    snapshot: { takenAt: s.takenAt, timeZone, workOrder },
  }, 0);
  await enable(store);
  const { approval } = workOrder;
  const client = {
    requestJira: async (path) => {
      if (path.includes('mypermissions')) return reply({ permissions: granted });
      if (path.includes('/approval')) {
        return reply({ values: approval && !approval.simulated ? [{
          finalDecision: 'approved', completedDate: { iso8601: approval.at }, approvers: [{ approverDecision: 'approved', approver: { accountId: approval.by } }],
        }] : [] });
      }
      return reply({ fields: { reporter: { accountId: workOrder.requester }, project: PROJECT } });
    },
    requestConfluence: async (path) => reply({ results: path.includes('/pages')
      ? pages.map((p, i) => ({ id: String(i), title: p.name, version: { number: p.currentVersion } })) : [{ id: '5' }] }),
  };
  return createPackHandlers({
    api: { asUser: () => client, asApp: () => client }, route, store, now: () => new Date(now), demoMode: s.demoMode === true,
    pack: { ...fire, documents: fire.documents.map((d) => ({ ...d, match: d.kind === 'procedure' ? 'proc' : d.match })) },
  });
}

test('the lists of cases left out name real cases', () => {
  const names = releaseCases.map(([name]) => name);
  for (const name of [...NOT_STORED, ...REFRESHED]) assert.ok(names.includes(name), name);
});

for (const [name, change, verdict, , now = NOW] of releaseCases.filter(([n]) => !NOT_STORED.includes(n))) {
  test(`replay release: ${name}`, async () => {
    const s = snapshot();
    // An override given before the details changed would not count, so the details are older here.
    s.workOrder.updatedAt = '2026-12-22T08:00:00Z';
    change(s);
    const handlers = await stored(s, now);
    const validator = () => handlers.validate({ issue: { id: '10031', key: 'WO-31' } });
    assert.equal((await validator()).result, verdict !== 'blocked', 'validator on the stored pack');
    const panel = (await handlers.load({ context })).result;
    if (!REFRESHED.includes(name)) assert.equal(panel.verdict, verdict, panel.message);
    const after = await validator();
    assert.equal(after.result, panel.ok, 'validator after the panel was opened');
    // The same reasons, all of them and nothing else, with times on the site clock. Only a changed procedure is
    // worded differently: the validator does not name the page to someone who may not be able to open it.
    if (!panel.ok) {
      const general = 'The procedure has changed since the pack was checked. Open the pack panel to see it.';
      const texts = panel.blocks.map((b) => (b.rule === 'procedure' && b.id !== 'procedure:missing' ? general : b.text));
      assert.equal(after.errorMessage, siteTimes([...new Set(texts)].join(' '), s.timeZone));
    }
  });
}

for (const [name, limits, extra, now, state, decides = null] of limitCases) {
  test(`replay limits: ${name}`, async () => {
    const store = createStore(sqliteSql());
    await enable(store);
    const { issued = [], ...rest } = extra;
    await store.save('register', 'main', { drawings: issued.map((d) => ({ ...d, status: 'issued', issuedDate: d.issuedAt, assetKeys: [] })) }, 0);
    await store.save('pack', '10031', { issueKey: 'WO-31', details: { assetKey: 'CV-3' }, drawings: {} }, 0);
    await store.save('gap', 'GAP-1', {
      type: 'impairment', assetKey: 'CV-3', issueId: '10031', workOrderKey: 'WO-31', status: 'open', openedAt: OPEN, limits,
      attestations: [], readings: [], events: [], escalations: [], ...rest,
    }, 0);
    const client = { requestJira: async () => reply({ permissions: granted, fields: { project: PROJECT } }) };
    const review = createReviewHandlers({ api: { asUser: () => client }, route, store, pack: fire, now: () => new Date(now) });
    const [shown] = (await review.reviewLoad({ context })).gaps;
    assert.equal(shown.state, state);
    assert.equal(shown.why, shown.limits.find((l) => l.id === decides)?.text ?? null, 'the panel names the limit that decided');
    const escalated = state === 'reached' ? 1 : 0;
    assert.equal((await sweepGaps(store, now)).escalated, escalated);
    const { escalations } = (await store.get('gap', 'GAP-1')).body;
    assert.equal(escalations.some((e) => e.cause === decides && e.text === shown.why), Boolean(escalated), 'the hourly run records the same one');
    assert.equal((await sweepGaps(store, now)).escalated, 0, 'once only');
  });
}
