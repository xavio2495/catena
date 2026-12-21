import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNotifier } from '../../src/gaps/notify.js';
import { createTransitionHandler } from '../../src/gaps/transitions.js';
import { sweepGaps } from '../../src/gaps/sweep.js';
import { openGap } from '../../src/gaps/gaps.js';
import { loadPack } from '../../src/rules/pack.js';
import { createStore } from '../../src/storage/documents.js';
import { sqliteSql } from '../storage/sqlite.js';
import { fire, lifting } from '../rules/fixtures.js';

const route = (parts, ...values) => parts.reduce((s, p, i) => s + values[i - 1] + p);
const now = () => new Date('2026-12-22T20:00:00Z');

function site() {
  const jira = { status: 'Out of service', commentStatus: 201, posted: [] };
  const client = {
    requestJira: async (path, options) => {
      if (path.endsWith('/comment')) {
        jira.posted.push({ path, ...JSON.parse(options.body) });
        return { ok: jira.commentStatus < 300, status: jira.commentStatus };
      }
      return { ok: true, json: async () => ({ fields: { status: { name: jira.status } } }) };
    },
  };
  const store = createStore(sqliteSql());
  const notify = createNotifier({ api: { asApp: () => client }, route, store, now });
  return { jira, store, notify, api: { asApp: () => client } };
}

const open = (s, limits) => openGap(s.store, {
  type: 'impairment', assetKey: 'CV-3', workOrderKey: 'WO-31', timeZone: 'Europe/London',
  actual: 'Jo Bloggs closed it', accountId: 'priya', at: '2026-12-22T06:00:00Z', limits,
});

test('an escalation is posted once, internally, with no personal data', async () => {
  const s = site();
  const id = await open(s, fire.limits);
  await sweepGaps(s.store, '2026-12-22T20:00:00Z', s.notify);
  await sweepGaps(s.store, '2026-12-22T21:00:00Z', s.notify);
  assert.equal(s.jira.posted.length, 1);
  assert.equal(s.jira.posted[0].public, false);
  assert.equal(s.jira.posted[0].path, '/rest/servicedeskapi/request/WO-31/comment');
  assert.doesNotMatch(s.jira.posted[0].body, /Jo Bloggs|priya/);
  assert.ok((await s.store.get('gap', id)).body.escalations[0].notifiedAt);
});

test('a refused comment keeps the escalation, fails the run and is retried', async () => {
  const s = site();
  const id = await open(s, fire.limits);
  s.jira.commentStatus = 403;
  await assert.rejects(sweepGaps(s.store, '2026-12-22T20:00:00Z', s.notify), /incomplete/);
  assert.match((await s.store.get('gap', id)).body.escalations[0].notifyError, /403/);
  s.jira.commentStatus = 201;
  await sweepGaps(s.store, '2026-12-22T21:00:00Z', s.notify);
  assert.equal(s.jira.posted.length, 2);
  assert.equal((await s.store.get('gap', id)).body.escalations[0].notifyError, null);
  assert.ok(s.jira.posted.every((p) => p.public === false));
});

const outOfService = { id: 'withdrawn', type: 'event', label: 'Taken out of service', event: 'out-of-service' };
const pack = { ...lifting, limits: [...lifting.limits, outOfService], transitions: [{ status: 'Out of service', event: 'out-of-service' }] };

test('a status named by the pack reaches its event limit, read from Jira', async () => {
  assert.deepEqual(loadPack(pack).errors, []);
  const s = site();
  const id = await open(s, pack.limits);
  await s.store.save('pack', '10031', { issueKey: 'WO-31' }, 0);
  const handle = createTransitionHandler({ api: s.api, route, store: s.store, pack, notify: s.notify, now });
  const update = { issue: { id: '10031', fields: { status: { name: 'Out of service' } } }, changelog: { items: [{ field: 'status' }] } };

  s.jira.status = 'In progress';
  await handle(update);
  await handle({ ...update, issue: { id: '999' } });
  assert.equal((await s.store.get('gap', id)).body.events.length, 0);

  s.jira.status = 'Out of service';
  await handle(update);
  await handle(update);
  const { body } = await s.store.get('gap', id);
  assert.equal(body.events.length, 1);
  assert.equal(body.escalations.length, 1);
  assert.equal(s.jira.posted.length, 1);
});

test('a pack cannot let a status close a gap or raise an unknown event', () => {
  for (const event of ['restoration-tests-passed', 'nothing']) {
    assert.equal(loadPack({ ...fire, transitions: [{ status: 'Done', event }] }).pack, null, event);
  }
});

test('an escalation goes to the issue id when the gap has one, so a move does not lose it', async () => {
  const s = site();
  await openGap(s.store, {
    type: 'impairment', assetKey: 'CV-3', issueId: '10031', workOrderKey: 'WO-31', timeZone: 'Europe/London',
    actual: 'closed', accountId: 'priya', at: '2026-12-22T06:00:00Z', limits: fire.limits,
  });
  await sweepGaps(s.store, '2026-12-22T20:00:00Z', s.notify);
  assert.equal(s.jira.posted[0].path, '/rest/servicedeskapi/request/10031/comment');
});

test('the hourly run spends no query on finished records whose tag is retired', async () => {
  const sql = sqliteSql();
  let queries = 0;
  const store = createStore({ prepare: (q) => { queries += 1; return sql.prepare(q); } });
  const record = { status: 'accepted', assetKey: 'CV-3', tag: { nonce: 'N1' }, retired: ['N1'] };
  for (let i = 0; i < 50; i++) await store.save('evidence', `WO-${i}`, record, 0);
  await store.save('evidence', 'WO-NOTAG', { ...record, tag: null }, 0);
  queries = 0;
  await sweepGaps(store, '2026-12-22T20:00:00Z');
  assert.ok(queries <= 3, `${queries} queries`);
  await store.save('evidence', 'WO-LIVE', { ...record, retired: [] }, 0);
  await sweepGaps(store, '2026-12-22T21:00:00Z');
  assert.deepEqual((await store.get('evidence', 'WO-LIVE')).body.retired, ['N1']);
});

test('two runs at once post one comment, and a claim left by a run that stopped is taken over', async () => {
  const s = site();
  const id = await open(s, fire.limits);
  await assert.rejects(sweepGaps(s.store, '2026-12-22T20:00:00Z', async () => false), /incomplete/);
  assert.deepEqual(await Promise.all([s.notify(id), s.notify(id)]), [true, true]);
  assert.equal(s.jira.posted.length, 1);

  const { body, version } = await s.store.get('gap', id);
  const left = (minutes) => ({ ...body, escalations: body.escalations.map((e) => ({ ...e, notifiedAt: undefined, sendingAt: new Date(Date.now() - minutes * 60_000).toISOString() })) });
  const next = await s.store.save('gap', id, left(5), version);
  await s.notify(id);
  assert.equal(s.jira.posted.length, 1, 'still being sent');
  await s.store.save('gap', id, left(20), next);
  await s.notify(id);
  assert.equal(s.jira.posted.length, 2);
  assert.ok((await s.store.get('gap', id)).body.escalations[0].notifiedAt);
});
