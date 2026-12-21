import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChecklistHandlers, createDeskHandlers } from '../../src/desk/handlers.js';
import { openGap } from '../../src/gaps/gaps.js';
import { createStore } from '../../src/storage/documents.js';
import { sqliteSql } from '../storage/sqlite.js';
import { fire } from '../rules/fixtures.js';

const route = (parts, ...values) => parts.reduce((s, p, i) => s + values[i - 1] + p);
const reply = (body) => ({ ok: true, json: async () => body });

async function site() {
  const may = { BROWSE_PROJECTS: [1], EDIT_ISSUES: [1] };
  const api = {
    asUser: () => ({
      requestJira: async (path, options) => {
        if (path.endsWith('/check')) {
          const [{ permissions: [permission], issues }] = JSON.parse(options.body).projectPermissions;
          return reply({ projectPermissions: [{ permission, issues: issues.filter((i) => may[permission].includes(i)) }] });
        }
        return reply({ permissions: Object.fromEntries(['BROWSE_PROJECTS', 'EDIT_ISSUES'].map((p) => [p, { havePermission: may[p].length > 0 }])) });
      },
    }),
  };
  const store = createStore(sqliteSql());
  const now = () => new Date('2026-12-22T09:00:00Z');
  const gaps = [];
  for (const [id, key] of [['1', 'WO-31'], ['2', 'HR-9']]) {
    await store.save('pack', id, { issueKey: key }, 0);
    gaps.push(await openGap(store, {
      type: 'impairment', assetKey: 'CV-3', workOrderKey: key, timeZone: 'Europe/London', actual: 'closed',
      accountId: 'priya', at: '2026-12-22T08:00:00Z', limits: fire.limits,
    }));
  }
  const desk = createDeskHandlers({ api, route, store, now });
  const checklist = createChecklistHandlers({ api, route, store, pack: fire, now });
  return { may, store, gaps, desk, checklist };
}

const context = { accountId: 'priya', extension: { issue: { id: '1', key: 'WO-31' } } };

test('the register shows only work orders the person may browse, and says when a list is cut short', async () => {
  const s = await site();
  const view = await s.desk.deskLoad({ context });
  assert.deepEqual(view.gaps.map((g) => g.workOrderKey), ['WO-31']);
  assert.deepEqual(view.gaps[0].reconfirm, ['Fire watch in place?']);
  assert.deepEqual(view.cut, []);
  const list = s.store.list;
  s.store.list = async (kind) => ({ ...(await list(kind)), truncated: kind === 'gap' });
  assert.deepEqual((await s.desk.deskLoad({ context })).cut, ['gaps']);
  await assert.rejects(s.desk.deskLoad({ context: {} }), /permission/);
});

test('a handover records the acknowledgement only on gaps the person may edit', async () => {
  const s = await site();
  const out = await s.desk.acknowledge({ payload: { gapIds: s.gaps }, context });
  assert.deepEqual([out.acknowledged, out.failed], [1, 1]);
  assert.equal((await s.store.get('gap', s.gaps[0])).body.handovers[0].by, 'priya');
  assert.equal((await s.store.get('gap', s.gaps[1])).body.handovers, undefined);
});

test('the notify list keeps the first time each was told and needs edit permission', async () => {
  const s = await site();
  await s.checklist.tick({ payload: { name: 'Insurer' }, context });
  const again = await s.checklist.tick({ payload: { name: 'Insurer' }, context });
  assert.equal(again.items[0].by, 'priya');
  assert.equal((await s.store.get('pack', '1')).version, 2);
  assert.ok((await s.checklist.tick({ payload: { name: '__proto__' }, context })).error);
  s.may.EDIT_ISSUES = [];
  await assert.rejects(s.checklist.tick({ payload: { name: 'Insurer' }, context }), /permission/);
});
