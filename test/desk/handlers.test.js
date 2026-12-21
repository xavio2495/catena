import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChecklistHandlers, createDeskHandlers } from '../../src/desk/handlers.js';
import { listNote, lostNote, matching } from '../../src/desk/list.js';
import { saveAsset } from '../../src/assets/index.js';
import { openGap } from '../../src/gaps/gaps.js';
import { createStore } from '../../src/storage/documents.js';
import { sqliteSql } from '../storage/sqlite.js';
import { OTHER, PROJECT, enable } from '../project.js';
import { fire } from '../rules/fixtures.js';

const route = (parts, ...values) => parts.reduce((s, p, i) => s + values[i - 1] + p);
const reply = (body) => ({ ok: true, json: async () => body });

async function site() {
  const may = { BROWSE_PROJECTS: [1], EDIT_ISSUES: [1] };
  // What Jira calls each work order now. One that was deleted is not in here.
  const jira = { 1: 'WO-31', 2: 'HR-9', 3: 'WO-40', 4: 'WO-41' };
  const failing = [];
  const project = {}; // where a work order is, when not in the project that is on
  const found = (options, seen) => reply({
    issueErrors: failing,
    issues: JSON.parse(options.body).issueIdsOrKeys.filter((id) => jira[id] && seen(Number(id))).map((id) => ({ id, key: jira[id], fields: { project: project[id] ?? PROJECT } })),
  });
  const api = {
    asApp: () => ({ requestJira: async (path, options) => found(options, () => true) }),
    asUser: () => ({
      requestJira: async (path, options) => {
        if (path.endsWith('/bulkfetch')) return found(options, (id) => may.BROWSE_PROJECTS.includes(id));
        if (path.endsWith('/check')) {
          const [{ permissions: [permission], issues }] = JSON.parse(options.body).projectPermissions;
          return reply({ projectPermissions: [{ permission, issues: issues.filter((i) => may[permission].includes(i)) }] });
        }
        if (path.includes('/issue/1?')) return reply({ fields: { project: project[1] ?? PROJECT } });
        return reply({ permissions: Object.fromEntries(['BROWSE_PROJECTS', 'EDIT_ISSUES'].map((p) => [p, { havePermission: may[p].length > 0 }])) });
      },
    }),
  };
  const store = createStore(sqliteSql(), () => 1);
  await enable(store);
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
  return { api, project, failing, jira, may, store, gaps, desk, checklist };
}

const context = { accountId: 'priya', extension: { issue: { id: '1', key: 'WO-31' }, project: { id: PROJECT.id } } };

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

// Three more work orders the person may see: CV-3 is at Riverside, HV-7 at Hilltop, and XX-1 has no asset record.
async function twoSites() {
  const s = await site();
  await saveAsset(s.store, { key: 'CV-3', name: 'Control valve', zone: 'Zone 3', building: 'Block A', site: 'Riverside' });
  await saveAsset(s.store, { key: 'HV-7', name: 'Hydrant valve', zone: 'Zone 1', building: 'Block B', site: 'Hilltop' });
  s.may.BROWSE_PROJECTS = [1, 3, 4];
  s.may.EDIT_ISSUES = [1, 3];
  const ids = { 'CV-3': s.gaps[0] };
  for (const [id, key, assetKey] of [['3', 'WO-40', 'HV-7'], ['4', 'WO-41', 'XX-1']]) {
    await s.store.save('pack', id, { issueKey: key }, 0);
    ids[assetKey] = await openGap(s.store, {
      type: 'impairment', assetKey, workOrderKey: key, timeZone: 'Europe/London', actual: 'closed',
      accountId: 'priya', at: '2026-12-22T08:00:00Z', limits: fire.limits,
    });
  }
  const records = [['WO-31', 'CV-3', 'submitted'], ['WO-40', 'HV-7', 'open'], ['WO-41', 'XX-1', 'accepted'], ['HR-9', 'CV-3', 'open']];
  for (const [key, assetKey, status] of records) await s.store.save('evidence', key, { assetKey, status, outcome: 'restored' }, 0);
  const owed = [['AB-1', 'WO-31', 'CV-3', '2026-12-21', 'open'], ['AB-2', 'WO-40', 'HV-7', '2026-12-22', 'open'],
    ['AB-3', 'WO-40', 'HV-7', '2026-12-01', 'closed'], ['AB-4', 'HR-9', 'CV-3', '2026-12-01', 'open']];
  for (const [id, workOrderKey, assetKey, dueDate, status] of owed) {
    await s.store.save('update', id, { workOrderKey, assetKey, title: id, dueDate, status }, 0);
  }
  return { ...s, ids };
}
const keys = (rows) => rows.map((r) => r.workOrderKey).sort();

test('two sites: each list holds only open items the person may see, and the filter narrows all of them', async () => {
  const s = await twoSites();
  const view = await s.desk.deskLoad({ context });
  assert.deepEqual(keys(view.gaps), ['WO-31', 'WO-40', 'WO-41']);
  assert.deepEqual(keys(view.inField), ['WO-31', 'WO-40']);
  assert.deepEqual(view.updates.map((u) => [u.title, u.overdue]).sort(), [['AB-1', true], ['AB-2', false]]);
  assert.deepEqual(view.unplaced, ['XX-1']);
  for (const wanted of [' hilltop ', 'Block B', 'zone 1', 'hv-7']) {
    for (const list of ['gaps', 'inField', 'updates']) assert.deepEqual(keys(matching(view[list], wanted)), ['WO-40'], `${list} ${wanted}`);
  }
  assert.equal(matching(view.gaps, '').length, 3);
  assert.deepEqual(matching(view.gaps, 'nowhere'), []);
  assert.equal(listNote(view, 'gaps', 3, 0), 'None match the filter. 3 hidden.');
  assert.equal(listNote(view, 'gaps', 3, 1), '1 of 3 match the filter.');
  assert.equal(listNote(view, 'gaps', 3, 3), null);
});

test('a handover on a filtered list acknowledges only that site, and counts what it could not', async () => {
  const s = await twoSites();
  const shown = matching((await s.desk.deskLoad({ context })).gaps, 'Hilltop').map((g) => g.id);
  const out = await s.desk.acknowledge({ payload: { gapIds: shown }, context });
  assert.deepEqual([out.acknowledged, out.failed], [1, 0]);
  assert.deepEqual(out.gaps.filter((g) => g.lastHandover).map((g) => g.workOrderKey), ['WO-40']);
  // WO-41 may be seen but not edited.
  const all = await s.desk.acknowledge({ payload: { gapIds: Object.values(s.ids) }, context });
  assert.deepEqual([all.acknowledged, all.failed], [2, 1]);
  assert.equal((await s.store.get('gap', s.ids['HV-7'])).body.handovers.length, 2);
  assert.equal((await s.store.get('gap', s.ids['XX-1'])).body.handovers, undefined);
});

test('every list says when it is empty, unreadable or cut short', async () => {
  const s = await site();
  const view = await s.desk.deskLoad({ context });
  assert.equal(listNote(view, 'field records', view.inField.length, 0), 'None found.');
  const list = s.store.list;
  s.store.list = async (kind) => {
    if (kind === 'evidence') throw new Error('down');
    return list(kind);
  };
  const broken = await s.desk.deskLoad({ context });
  assert.match(listNote(broken, 'field records', 0, 0), /Could not be read/);
  assert.equal(broken.gaps.length, 1);
  assert.equal(listNote(broken, 'as-built updates', 0, 0), 'None found.');
  s.store.list = async (kind) => ({ ...(await list(kind)), truncated: kind === 'pack' });
  assert.match(listNote(await s.desk.deskLoad({ context }), 'as-built updates', 0, 0), /None found. This list was cut short/);
  s.store.list = async (kind) => { if (kind === 'pack') throw new Error('down'); return list(kind); };
  await assert.rejects(s.desk.deskLoad({ context }));
});

test('a handover is refused, not half recorded, when the gaps cannot be read', async () => {
  const s = await site();
  const list = s.store.list;
  s.store.list = async (kind) => { if (kind === 'gap') throw new Error('down'); return list(kind); };
  await assert.rejects(s.desk.acknowledge({ payload: { gapIds: s.gaps }, context }), /nothing was acknowledged/);
  assert.equal((await s.store.get('gap', s.gaps[0])).body.handovers, undefined);
});

test('a moved work order keeps its rows on the desk, under its new key', async () => {
  const s = await twoSites();
  s.jira[1] = 'NEW-5';
  const shows = async () => {
    const view = await s.desk.deskLoad({ context });
    for (const list of ['gaps', 'inField', 'updates']) assert.ok(keys(view[list]).includes('NEW-5'), list);
    assert.ok(!JSON.stringify(view).includes('WO-31'));
    assert.equal(lostNote(view.lost), null);
  };
  await shows();
  // Opening the pack again stores the new key and keeps the old one.
  await s.store.save('pack', '1', { issueKey: 'NEW-5', formerKeys: ['WO-31'] }, 1);
  await shows();
  // A row that stores the id needs no pack at all.
  await s.store.save('gap', 'GAP-new', { ...(await s.store.get('gap', s.ids['CV-3'])).body, issueId: '1', workOrderKey: 'GONE-1' }, 0);
  await shows();
  const out = await s.desk.acknowledge({ payload: { gapIds: ['GAP-new', s.ids['CV-3']] }, context });
  assert.deepEqual([out.acknowledged, out.failed], [2, 0]);
});

test('open items of a deleted work order are counted without details; hidden ones are not reported as lost', async () => {
  const s = await twoSites();
  assert.deepEqual((await s.desk.deskLoad({ context })).lost, { gaps: 0, records: 0, updates: 0, checked: true });
  delete s.jira[3];
  await s.store.save('gap', 'GAP-orphan', { ...(await s.store.get('gap', s.ids['CV-3'])).body, workOrderKey: 'OLD-1', actual: 'secret' }, 0);
  const view = await s.desk.deskLoad({ context });
  assert.deepEqual(view.lost, { gaps: 2, records: 1, updates: 1, checked: true });
  assert.ok(!/secret|OLD-1|WO-40|HV-7/.test(JSON.stringify(view)));
  assert.match(lostNote(view.lost), /2 open gap\(s\), 1 pack\(s\) in the field, 1 as-built update\(s\) belong/);
  s.api.asApp = () => { throw new Error('down'); };
  assert.match(lostNote((await s.desk.deskLoad({ context })).lost), /could not check/);
});

test('a work order Jira failed to read stops the page instead of dropping its rows', async () => {
  const s = await site();
  s.failing.push({ id: '1', errorMessage: 'timeout' });
  await assert.rejects(s.desk.deskLoad({ context }), /could not read every work order/);
});

test('an as-built update is overdue by the date at its own site', async () => {
  const s = await site();
  // 09:00 UTC on the 22nd is still the 21st in Pago Pago.
  for (const [id, timeZone] of [['AB-1', 'Pacific/Pago_Pago'], ['AB-2', 'Europe/London'], ['AB-3', undefined], ['AB-4', 'Not/AZone']]) {
    await s.store.save('update', id, { workOrderKey: 'WO-31', assetKey: 'CV-3', title: id, dueDate: '2026-12-21', status: 'open', timeZone }, 0);
  }
  const { updates } = await s.desk.deskLoad({ context });
  assert.deepEqual(updates.map((u) => u.overdue), [false, true, true, true]);
});

test('the desk of a project that is off shows and saves nothing', async () => {
  const s = await site();
  const there = { ...context, extension: { ...context.extension, project: { id: OTHER.id } } };
  assert.deepEqual(await s.desk.deskLoad({ context: there }), { off: true, canTurnOn: false });
  await assert.rejects(s.desk.acknowledge({ payload: { gapIds: s.gaps }, context: there }), /off in this space/);
  await assert.rejects(s.desk.deskLoad({ context: { accountId: 'priya', extension: {} }, payload: { projectId: PROJECT.id } }), /permission/);
  s.project[1] = OTHER;
  await assert.rejects(s.checklist.checklist({ context }), /off in this space/);
  await assert.rejects(s.checklist.tick({ payload: { name: 'Insurer' }, context }), /off in this space/);
});

test('work orders in a project that is off are only counted on the desk, and come back when it is on', async () => {
  const s = await site();
  s.project[1] = OTHER;
  const view = await s.desk.deskLoad({ context });
  assert.deepEqual([view.gaps, view.lost.gaps], [[], 1]);
  assert.match(lostNote(view.lost), /or is in a space where Catena is off/);
  const out = await s.desk.acknowledge({ payload: { gapIds: s.gaps }, context });
  assert.deepEqual([out.acknowledged, out.failed], [0, 2]);
  assert.equal((await s.store.get('gap', s.gaps[0])).body.handovers, undefined);
  await enable(s.store, OTHER);
  assert.equal((await s.desk.deskLoad({ context })).gaps.length, 1);
});
